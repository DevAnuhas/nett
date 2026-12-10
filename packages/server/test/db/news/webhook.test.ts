/**
 * Resend's webhook events applied to the consent record (news/webhook.ts, D-190): an unsubscribe in
 * Resend, a permanent or temporary bounce, a complaint, once per delivery, and never over a newer
 * choice. Each test owns its users, addresses and UTC day (the counters are per day).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ResendEvent } from '../../../src/contracts-news.ts';
import type { Sql } from '../../../src/db.ts';
import { applyResendEvent, parseResendEvent } from '../../../src/news/webhook.ts';
import { asUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  address,
  confirmedUser,
  consentsOf,
  emailHash,
  footerSubscriber,
  forgetAddress,
  hex64,
  forgetDeliveries,
  newsDays,
  subscriberOf,
} from './kit.ts';

/** This file's webhook delivery ids all start so, for its afterAll to remove them. */
const DELIVERIES = `msg_hook_${crypto.randomUUID().slice(0, 8)}_`;
/** When an ignored event says it happened: it touches nothing, so any fixed day will do. */
const IGNORED_AT = new Date('2150-06-01T00:00:00.000Z');

function delivery(): string {
  return `${DELIVERIES}${crypto.randomUUID().replaceAll('-', '')}`;
}

function event(over: Partial<ResendEvent>): ResendEvent {
  return { deliveryId: delivery(), kind: 'ignored', contactId: null, emails: [], at: IGNORED_AT, ...over };
}

async function counters(at: Date): Promise<{ bounces: number; complaints: number }> {
  const [row] = await testSql()<{ bounces: number; complaints: number }[]>`
    select coalesce(sum(bounces), 0)::int as bounces, coalesce(sum(complaints), 0)::int as complaints
    from nett.news_daily where day = (${at}::timestamptz at time zone 'UTC')::date`;
  return row ?? { bounces: -1, complaints: -1 };
}

async function subscribe(user: TestUser, at: Date): Promise<void> {
  await asUser(user, async (ctx) => {
    await ctx.tx`select * from nett.news_record_my_consent(true, 'settings', 'settings-v1', ${at})`;
  });
}

describe('news webhook', () => {
  const users: TestUser[] = [];
  const addresses: string[] = [];
  const days = newsDays();
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await Promise.all(addresses.map(async (email) => forgetAddress(admin, email)));
    await days.forget(admin);
    await forgetDeliveries(admin, DELIVERIES);
    await admin.end({ timeout: 5 });
  });

  async function person(label: string): Promise<TestUser> {
    const user = await confirmedUser(label);
    users.push(user);
    return user;
  }

  /** A confirmed footer subscriber for a new address, holding `contactId`. */
  async function footer(label: string, contactId: string, at: Date): Promise<string> {
    const email = address(label);
    addresses.push(email);
    const token = hex64();
    await testSql()`
      select * from nett.news_begin_signup(${email}, ${await emailHash(email)}, ${hex64()}, ${token},
        'footer-v1', ${at}, ${new Date(at.getTime() + 86_400_000)}, 1000, 10, 10)`;
    await testSql()`select * from nett.news_confirm(${token}, ${at})`;
    await admin`update nett.news_subscribers set resend_contact_id = ${contactId}, email = null
      where email_hash = ${await emailHash(email)}`;
    return email;
  }

  it('withdraws whoever holds the contact when the person unsubscribes in Resend', async () => {
    const at = days.take();
    const user = await person('news-hook-unsub');
    await subscribe(user, at);
    const contactId = crypto.randomUUID();
    await admin`update nett.news_subscribers set resend_contact_id = ${contactId} where owner_id = ${user.userId}`;
    const applied = await applyResendEvent(
      { sql: testSql() },
      event({ kind: 'unsubscribed', contactId, at: new Date(at.getTime() + 60_000) }),
    );
    const row = await subscriberOf(user.userId);
    const consents = await consentsOf(row?.id);
    expect({ applied, state: row?.state, last: consents.at(-1) }).toStrictEqual({
      applied: 'applied',
      state: 'withdrawn',
      last: {
        state: 'withdrawn',
        source: 'resend',
        consent_version: null,
        reason: 'unsubscribed',
        owner_id: user.userId,
      },
    });
  });

  it('finds the person by the contact’s address when no subscriber holds its id any more', async () => {
    const at = days.take();
    const user = await person('news-hook-fallback');
    await subscribe(user, at);
    await admin`update nett.news_subscribers set resend_contact_id = ${crypto.randomUUID()}
      where owner_id = ${user.userId}`;
    const applied = await applyResendEvent(
      { sql: testSql() },
      event({
        kind: 'unsubscribed',
        contactId: crypto.randomUUID(),
        emails: [user.email.toUpperCase()],
        at: new Date(at.getTime() + 60_000),
      }),
    );
    const row = await subscriberOf(user.userId);
    expect({ applied, state: row?.state }).toStrictEqual({ applied: 'applied', state: 'withdrawn' });
  });

  it('withdraws only the contact’s holder when one holds its id, whatever address the event names', async () => {
    const at = days.take();
    const [holder, other] = await Promise.all([person('news-hook-holder'), person('news-hook-other')]);
    await Promise.all([subscribe(holder, at), subscribe(other, at)]);
    const contactId = crypto.randomUUID();
    await admin`update nett.news_subscribers set resend_contact_id = ${contactId} where owner_id = ${holder.userId}`;
    await applyResendEvent(
      { sql: testSql() },
      event({ kind: 'unsubscribed', contactId, emails: [other.email], at: new Date(at.getTime() + 60_000) }),
    );
    const [a, b] = await Promise.all([subscriberOf(holder.userId), subscriberOf(other.userId)]);
    expect([a?.state, b?.state]).toStrictEqual(['withdrawn', 'subscribed']);
  });

  it('withdraws and counts a complaint and a permanent bounce, by address, for accounts and footer addresses', async () => {
    const at = days.take();
    const later = new Date(at.getTime() + 60_000);
    const user = await person('news-hook-complaint');
    await subscribe(user, at);
    const bounced = await footer('news-hook-bounce', crypto.randomUUID(), at);
    await applyResendEvent(
      { sql: testSql() },
      event({ kind: 'complained', emails: [user.email], at: later }),
    );
    await applyResendEvent({ sql: testSql() }, event({ kind: 'bounced', emails: [bounced], at: later }));
    const account = await subscriberOf(user.userId);
    const footerRow = await footerSubscriber(bounced);
    const [accountConsents, footerConsents] = await Promise.all([
      consentsOf(account?.id),
      consentsOf(footerRow?.id),
    ]);
    expect({
      states: [account?.state, footerRow?.state],
      reasons: [accountConsents.at(-1)?.reason, footerConsents.at(-1)?.reason],
      counted: await counters(later),
      due: [
        account?.synced_revision !== account?.revision,
        footerRow?.synced_revision !== footerRow?.revision,
      ],
    }).toStrictEqual({
      states: ['withdrawn', 'withdrawn'],
      reasons: ['complained', 'bounced'],
      counted: { bounces: 1, complaints: 1 },
      due: [true, true],
    });
  });

  it('only counts a temporary bounce', async () => {
    const at = days.take();
    const user = await person('news-hook-soft');
    await subscribe(user, at);
    const later = new Date(at.getTime() + 60_000);
    await applyResendEvent(
      { sql: testSql() },
      event({ kind: 'soft_bounced', emails: [user.email], at: later }),
    );
    const row = await subscriberOf(user.userId);
    expect({ state: row?.state, counted: await counters(later) }).toStrictEqual({
      state: 'subscribed',
      counted: { bounces: 1, complaints: 0 },
    });
  });

  it('applies a delivery once, ignores events Nett does not read, and never undoes a newer choice', async () => {
    const at = days.take();
    const user = await person('news-hook-once');
    await subscribe(user, at);
    const stale = event({ kind: 'complained', emails: [user.email], at: new Date(at.getTime() - 60_000) });
    const repeat = event({ kind: 'soft_bounced', emails: [user.email], at });
    const outcomes = [
      await applyResendEvent({ sql: testSql() }, stale),
      await applyResendEvent({ sql: testSql() }, repeat),
      await applyResendEvent({ sql: testSql() }, repeat),
      await applyResendEvent({ sql: testSql() }, event({ kind: 'ignored' })),
    ];
    const row = await subscriberOf(user.userId);
    expect({
      outcomes,
      state: row?.state,
      counted: await counters(at),
    }).toStrictEqual({
      outcomes: ['applied', 'applied', 'duplicate', 'ignored'],
      state: 'subscribed',
      counted: { bounces: 1, complaints: 1 },
    });
  });
});

const NEWS = 'Nett <news@news.nettsavings.com>';

describe('parseResendEvent', () => {
  const at = '2026-12-10T08:00:00.000Z';

  it('ignores a bounce or complaint of mail news did not send: sign-in mail never withdraws news', () => {
    const id = 'msg_sample';
    const notNews: [string, Record<string, unknown>][] = [
      [
        'email.bounced',
        {
          from: 'Nett <sign-in@mail.nettsavings.com>',
          to: ['reader@nett.test'],
          bounce: { type: 'Permanent' },
        },
      ],
      ['email.complained', { from: 'sign-in@mail.nettsavings.com', to: ['reader@nett.test'] }],
      ['email.bounced', { to: ['reader@nett.test'], bounce: { type: 'Permanent' } }],
      ['email.bounced', { from: 'Someone <news@news.nettsavings.com.example>', to: ['reader@nett.test'] }],
    ];
    expect(
      notNews.map(([type, data]) => parseResendEvent({ type, created_at: at, data }, id)?.kind),
    ).toStrictEqual(['ignored', 'ignored', 'ignored', 'ignored']);
    expect(
      parseResendEvent(
        {
          type: 'email.complained',
          created_at: at,
          data: { from: 'news@news.nettsavings.com', to: 'reader@nett.test' },
        },
        id,
      )?.kind,
    ).toBe('complained');
  });

  it('reads an unsubscribe, a bounce and a complaint, and nothing else', () => {
    const id = 'msg_sample';
    expect([
      parseResendEvent(
        {
          type: 'contact.updated',
          created_at: at,
          data: { id: 'contact-1', email: 'x@nett.test', unsubscribed: true },
        },
        id,
      ),
      parseResendEvent(
        { type: 'contact.updated', created_at: at, data: { id: 'contact-1', unsubscribed: false } },
        id,
      ),
      parseResendEvent(
        {
          type: 'email.bounced',
          created_at: at,
          data: {
            from: NEWS,
            to: ['Reader@Nett.Test', 'reader@nett.test', 'not an address'],
            bounce: { type: 'Permanent' },
          },
        },
        id,
      ),
      parseResendEvent(
        {
          type: 'email.bounced',
          created_at: at,
          data: { from: NEWS, to: ['reader@nett.test'], bounce: { type: 'Transient' } },
        },
        id,
      ),
      parseResendEvent(
        { type: 'email.complained', created_at: at, data: { from: NEWS, to: 'reader@nett.test' } },
        id,
      ),
      parseResendEvent({ type: 'email.delivered', created_at: at, data: { to: ['reader@nett.test'] } }, id),
    ]).toStrictEqual([
      {
        deliveryId: id,
        kind: 'unsubscribed',
        contactId: 'contact-1',
        emails: ['x@nett.test'],
        at: new Date(at),
      },
      { deliveryId: id, kind: 'ignored', contactId: null, emails: [], at: new Date(at) },
      { deliveryId: id, kind: 'bounced', contactId: null, emails: ['reader@nett.test'], at: new Date(at) },
      {
        deliveryId: id,
        kind: 'soft_bounced',
        contactId: null,
        emails: ['reader@nett.test'],
        at: new Date(at),
      },
      { deliveryId: id, kind: 'complained', contactId: null, emails: ['reader@nett.test'], at: new Date(at) },
      { deliveryId: id, kind: 'ignored', contactId: null, emails: [], at: new Date(at) },
    ]);
  });

  it('refuses a body that is not an event', () => {
    expect(
      [
        null,
        [],
        'event',
        { type: 'email.bounced', data: { to: [] } },
        { type: 'email.bounced', created_at: 'yesterday', data: {} },
        { created_at: at, data: {} },
        { type: 'email.bounced', created_at: at },
        { type: 'contact.updated', created_at: at, data: { unsubscribed: true } },
        { type: 'contact.updated', created_at: at, data: { id: '../x', unsubscribed: true } },
      ].map((body) => parseResendEvent(body, 'msg_sample')),
    ).toStrictEqual(Array.from({ length: 9 }, () => null));
  });
});
