/**
 * The website's footer and the links in news emails (news/footer.ts, docs/email.md, D-189, D-190):
 * a signup, its confirmation, and the one-click unsubscribe, against the database and a fake Resend.
 *
 * Isolation: each test owns its addresses, its IP (an IPv6 documentation address) and its UTC day
 * (kit.ts ownDay, centuries away), so the per-address, per-IP and daily counts are its own. Footer
 * rows have no owner: each test removes what its addresses left, through the admin connection.
 */
import { NEWS_TOKEN_TTL_MS } from '@nett/core/news.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../../../src/db.ts';
import { confirm, subscribeFromFooter, unsubscribeOneClick } from '../../../src/news/footer.ts';
import { unsubscribeToken } from '../../../src/news/tokens.ts';
import { fakeResend, resendOutage, resendRefusal } from '../../support/resend-fake.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  TOKEN_SECRET,
  address,
  consentsOf,
  emailHash,
  footerSubscriber,
  forgetAddress,
  newsDeps,
  newsDays,
  subscriberOf,
  testIp,
  tokenSentTo,
  userWithAddress,
} from './kit.ts';

const VERSION = 'footer-2026-12';

interface PendingRow {
  email: string | null;
  confirmed: boolean;
}

async function pendingOf(email: string): Promise<PendingRow[]> {
  return [
    ...(await testSql()<PendingRow[]>`
      select email, confirmed_at is not null as confirmed from nett.news_pending
      where email_hash = ${await emailHash(email)} order by created_at`),
  ];
}

/** A footer signup of `email` from `ip` at `at`, as the website posts it. */
async function signup(
  resend: FakeResend,
  at: Date,
  post: { email: unknown; ip: string; cap?: number },
): Promise<string> {
  return subscribeFromFooter(newsDeps(resend, { now: () => at, cap: post.cap }), {
    email: post.email,
    source: 'footer',
    consentVersion: VERSION,
    ip: post.ip,
  });
}

async function sentOn(at: Date): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`select nett.news_sent_on(${at}) as n`;
  return row?.n ?? -1;
}

describe('news footer', () => {
  const addresses: string[] = [];
  const users: TestUser[] = [];
  const days = newsDays();
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await Promise.all(addresses.map(async (email) => forgetAddress(admin, email)));
    await days.forget(admin);
    await admin.end({ timeout: 5 });
  });

  function own(label: string): string {
    const email = address(label);
    addresses.push(email);
    return email;
  }

  it('stores a pending signup and sends one confirmation; nothing reaches Resend’s list yet', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-footer-new');
    const answer = await signup(resend, at, { email: `  ${email.toUpperCase()} `, ip: testIp() });
    expect({
      answer,
      sentTo: resend.sent.map((e) => e.to),
      contacts: resend.contacts.size,
      pending: await pendingOf(email),
      subscriber: await footerSubscriber(email),
      sentToday: await sentOn(at),
    }).toStrictEqual({
      answer: 'sent',
      sentTo: [email],
      contacts: 0,
      pending: [{ email, confirmed: false }],
      subscriber: null,
      sentToday: 1,
    });
  });

  it('answers the same, and does the same, for a new address, a subscribed one and an account’s', async () => {
    const resend = fakeResend();
    const at = days.take();
    const ip = testIp();
    const fresh = own('news-same-new');
    const subscribed = own('news-same-known');
    const accountEmail = own('news-same-account');
    users.push(await userWithAddress(accountEmail, true));
    await signup(resend, at, { email: subscribed, ip });
    await confirm(newsDeps(resend, { now: () => at }), tokenSentTo(resend, subscribed));
    const before = resend.sent.length;
    const answers = [
      await signup(resend, at, { email: fresh, ip }),
      await signup(resend, at, { email: subscribed, ip }),
      await signup(resend, at, { email: accountEmail, ip }),
    ];
    expect({
      answers,
      emails: resend.sent.slice(before).map((e) => [e.to, e.subject]),
    }).toStrictEqual({
      answers: ['sent', 'sent', 'sent'],
      emails: [
        [fresh, 'Confirm your Nett news'],
        [subscribed, 'Confirm your Nett news'],
        [accountEmail, 'Confirm your Nett news'],
      ],
    });
  });

  it('refuses what is not a signup, and sends nothing', async () => {
    const resend = fakeResend();
    const at = days.take();
    const deps = newsDeps(resend, { now: () => at });
    const ip = testIp();
    const answers = await Promise.all([
      subscribeFromFooter(deps, { email: 'not an address', source: 'footer', consentVersion: VERSION, ip }),
      subscribeFromFooter(deps, { email: own('news-src'), source: 'settings', consentVersion: VERSION, ip }),
      subscribeFromFooter(deps, {
        email: own('news-ver'),
        source: 'footer',
        consentVersion: 'Not A Version',
        ip,
      }),
      subscribeFromFooter(deps, { email: own('news-none'), source: 'footer', consentVersion: null, ip }),
      subscribeFromFooter(deps, { email: 42, source: 'footer', consentVersion: VERSION, ip }),
    ]);
    expect({ answers, sent: resend.sent.length, sentToday: await sentOn(at) }).toStrictEqual({
      answers: ['invalid', 'invalid', 'invalid', 'invalid', 'invalid'],
      sent: 0,
      sentToday: 0,
    });
  });

  it('sends an address at most 3 confirmations an hour, answering the same after', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-per-address');
    const answers: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, as a person would
      answers.push(await signup(resend, new Date(at.getTime() + i * 60_000), { email, ip: testIp() }));
    }
    const nextHour = await signup(resend, new Date(at.getTime() + 61 * 60_000), { email, ip: testIp() });
    expect({ answers, nextHour, sent: resend.sent.length }).toStrictEqual({
      answers: ['sent', 'sent', 'sent', 'sent', 'sent'],
      nextHour: 'sent',
      sent: 4,
    });
  });

  it('takes 10 signups an hour from one IP, then says try tomorrow; another IP still works', async () => {
    const resend = fakeResend();
    const at = days.take();
    const ip = testIp();
    const answers: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, so the count is exact
      answers.push(await signup(resend, at, { email: own(`news-ip-${String(i)}`), ip }));
    }
    const elsewhere = await signup(resend, at, { email: own('news-ip-other'), ip: testIp() });
    expect({ answers, elsewhere, sent: resend.sent.length }).toStrictEqual({
      answers: [...Array.from({ length: 10 }, () => 'sent'), 'try_tomorrow'],
      elsewhere: 'sent',
      sent: 11,
    });
  });

  it('stops at the day’s cap, all at once too, and opens again the next UTC day', async () => {
    const resend = fakeResend();
    const at = days.take(23 * 3_600_000);
    const answers = await Promise.all(
      Array.from({ length: 5 }, async (_, i) =>
        signup(resend, at, { email: own(`news-cap-${String(i)}`), ip: testIp(), cap: 3 }),
      ),
    );
    const tomorrow = await signup(resend, days.also(new Date(at.getTime() + 2 * 3_600_000)), {
      email: own('news-cap-next'),
      ip: testIp(),
      cap: 3,
    });
    expect({
      sent: answers.filter((a) => a === 'sent').length,
      refused: answers.filter((a) => a === 'try_tomorrow').length,
      emails: resend.sent.length,
      tomorrow,
    }).toStrictEqual({ sent: 3, refused: 2, emails: 4, tomorrow: 'sent' });
  });

  it('drops a signup Resend refused and gives its send back; keeps one whose answer was lost, and its send', async () => {
    const resend = fakeResend();
    const at = days.take();
    const refused = own('news-refused');
    const lost = own('news-lost');
    resend.failNext('send', resendRefusal());
    const first = await signup(resend, at, { email: refused, ip: testIp() });
    const afterRefusal = await sentOn(at);
    resend.failNext('send', resendOutage());
    const second = await signup(resend, at, { email: lost, ip: testIp() });
    expect({
      answers: [first, second],
      counted: [afterRefusal, await sentOn(at)],
      pending: [await pendingOf(refused), await pendingOf(lost)],
    }).toStrictEqual({
      answers: ['unavailable', 'unavailable'],
      counted: [0, 1],
      // The lost one may have gone: its link must still work.
      pending: [[], [{ email: lost, confirmed: false }]],
    });
  });

  it('confirms a signup whose confirmation was sent but whose answer was lost', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-lost-confirm');
    resend.failNext('send', resendOutage());
    // The fake records the email before failing, as Resend may send and lose the answer.
    const answer = await signup(resend, at, { email, ip: testIp() });
    const confirmed = await confirm(newsDeps(resend, { now: () => at }), tokenSentTo(resend, email));
    expect([answer, confirmed]).toStrictEqual(['unavailable', 'confirmed']);
  });

  it('confirms once: records the consent, makes the contact, keeps the address for the welcome; a second tap says confirmed', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-confirm');
    await signup(resend, at, { email, ip: testIp() });
    const token = tokenSentTo(resend, email);
    const deps = newsDeps(resend, { now: () => new Date(at.getTime() + 60_000) });
    const first = await confirm(deps, token);
    const subscriber = await footerSubscriber(email);
    const again = await confirm(deps, token);
    const contact = resend.contactFor(email);
    expect({
      first,
      again,
      subscriber: {
        state: subscriber?.state,
        email: subscriber?.email,
        contact: subscriber?.resend_contact_id,
        synced: subscriber?.synced_revision === subscriber?.revision,
        welcomeDue: subscriber?.welcome_due_at,
      },
      consents: await consentsOf(subscriber?.id),
      contact: { unsubscribed: contact?.unsubscribed, properties: contact?.properties },
      pending: await pendingOf(email),
    }).toStrictEqual({
      first: 'confirmed',
      again: 'confirmed',
      // The address stays until the welcome goes (D-189 as amended), then goes too.
      subscriber: {
        state: 'subscribed',
        email,
        contact: contact?.id,
        synced: true,
        welcomeDue: new Date(at.getTime() + 60_000),
      },
      consents: [
        { state: 'subscribed', source: 'footer', consent_version: VERSION, reason: null, owner_id: null },
      ],
      contact: { unsubscribed: false, properties: { banks: '', setup: '' } },
      pending: [{ email: null, confirmed: true }],
    });
  });

  it('expires a link after 7 days, and refuses one it never sent', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-expired');
    await signup(resend, at, { email, ip: testIp() });
    const token = tokenSentTo(resend, email);
    const late = newsDeps(resend, { now: () => new Date(at.getTime() + NEWS_TOKEN_TTL_MS) });
    const answers = await Promise.all([
      confirm(late, token),
      confirm(late, 'A'.repeat(43)),
      confirm(late, 'not a token'),
      confirm(late, null),
    ]);
    expect({
      answers,
      subscriber: await footerSubscriber(email),
      contacts: resend.contacts.size,
    }).toStrictEqual({
      answers: ['expired', 'expired', 'expired', 'expired'],
      subscriber: null,
      contacts: 0,
    });
  });

  it('confirms even when Resend is down, keeping the address until the hourly sync makes the contact', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-confirm-down');
    await signup(resend, at, { email, ip: testIp() });
    resend.failNext('upsert', resendOutage());
    const answer = await confirm(newsDeps(resend, { now: () => at }), tokenSentTo(resend, email));
    const subscriber = await footerSubscriber(email);
    expect({
      answer,
      state: subscriber?.state,
      email: subscriber?.email,
      due: subscriber?.synced_revision !== subscriber?.revision,
      contacts: resend.contacts.size,
    }).toStrictEqual({ answer: 'confirmed', state: 'subscribed', email, due: true, contacts: 0 });
  });

  it('unsubscribes in one click: records the withdrawal and unsubscribes the contact; the old link is spent', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-unsubscribe');
    await signup(resend, at, { email, ip: testIp() });
    const confirmToken = tokenSentTo(resend, email);
    const deps = newsDeps(resend, { now: () => at });
    await confirm(deps, confirmToken);
    const subscriber = await footerSubscriber(email);
    const token = await unsubscribeToken(TOKEN_SECRET, String(subscriber?.id));
    const later = newsDeps(resend, { now: () => new Date(at.getTime() + 60_000) });
    const answer = await unsubscribeOneClick(later, token);
    const twice = await unsubscribeOneClick(later, token);
    const reconfirm = await confirm(later, confirmToken);
    const after = await footerSubscriber(email);
    const consents = await consentsOf(subscriber?.id);
    expect({
      answers: [answer, twice, reconfirm],
      state: after?.state,
      consents: consents.map((c) => [c.state, c.source]),
      contact: resend.contactFor(email)?.unsubscribed,
    }).toStrictEqual({
      answers: ['unsubscribed', 'unsubscribed', 'expired'],
      state: 'withdrawn',
      consents: [
        ['subscribed', 'footer'],
        ['withdrawn', 'unsubscribe_link'],
      ],
      contact: true,
    });
  });

  it('refuses a forged unsubscribe link, and says unsubscribed for a valid one whose subscriber is gone', async () => {
    const resend = fakeResend();
    const deps = newsDeps(resend, { now: () => days.take() });
    const gone = await unsubscribeToken(TOKEN_SECRET, crypto.randomUUID());
    const forged = await unsubscribeToken('a-different-secret-0123456789abcdefgh', crypto.randomUUID());
    await expect(
      Promise.all([
        unsubscribeOneClick(deps, gone),
        unsubscribeOneClick(deps, forged),
        unsubscribeOneClick(deps, 'nonsense'),
        unsubscribeOneClick(deps, null),
      ]),
    ).resolves.toStrictEqual(['unsubscribed', 'invalid', 'invalid', 'invalid']);
    expect(resend.calls).toStrictEqual([]);
  });

  it('records a footer confirmation on the account with that confirmed address, with the account’s properties', async () => {
    const resend = fakeResend();
    const at = days.take();
    const email = own('news-footer-account');
    const user = await userWithAddress(email, true);
    users.push(user);
    await testSql()`
      insert into nett.accounts (owner_id, kind, name, currency, bank_code)
      values (${user.userId}, 'bank', 'Sample savings', 'LKR', 'sampath')`;
    await signup(resend, at, { email, ip: testIp() });
    await confirm(newsDeps(resend, { now: () => at }), tokenSentTo(resend, email));
    const row = await subscriberOf(user.userId);
    expect({
      state: row?.state,
      footer: await footerSubscriber(email),
      contact: resend.contactFor(email)?.properties,
    }).toStrictEqual({ state: 'subscribed', footer: null, contact: { banks: 'sampath', setup: '' } });
  });
});
