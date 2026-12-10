/**
 * What the sync pushes to Resend (news/sync.ts, D-188): only what changed, never undoing an
 * unsubscribe made at Resend, one contact per address after a merge. Overlapping pushes:
 * sync-overlap.test.ts. Same isolation as jobs.test.ts: a rolled-back admin transaction on a 1990
 * clock (jobs-kit.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { at, jobDeps, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { HOUR, confirmedUser } from './kit.ts';

/** The contact Resend has for an address: subscribed, unsubscribed, or absent. */
function flagAt(resend: FakeResend, email: string): 'subscribed' | 'unsubscribed' | 'absent' {
  const contact = resend.contactFor(email);
  if (contact === undefined) return 'absent';
  return contact.unsubscribed ? 'unsubscribed' : 'subscribed';
}

describe('news sync', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  async function person(label: string): Promise<TestUser> {
    const user = await confirmedUser(label);
    users.push(user);
    return user;
  }

  async function rolledBack<T>(fn: (tx: TxSql) => Promise<T>): Promise<T> {
    return inRollback(fn, { sql: admin });
  }
  it('pushes changed properties without touching an unsubscribe made at Resend', async () => {
    const user = await person('news-sync-props');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: user.email,
      unsubscribed: true,
      properties: { banks: '', setup: '' },
    });
    const outcome = await rolledBack(async (tx) => {
      await subscriber(tx, {
        ownerId: user.userId,
        contactId: contact.id,
        contactEmail: user.email,
        syncedState: 'subscribed',
        syncedProperties: { banks: [], setup: [] },
        synced: true,
      });
      await tx`insert into nett.accounts (owner_id, kind, name, currency, bank_code)
        values (${user.userId}, 'bank', 'Sample savings', 'LKR', 'sampath')`;
      const first = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      const again = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      return { first: first.counts, again: again.counts };
    });
    expect({
      ...outcome,
      contact: resend.contacts.get(contact.id),
      calls: resend.calls.slice(1),
    }).toStrictEqual({
      first: { properties: 1, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      again: { properties: 0, claimed: 0, synced: 0, stale: 0, gone: 0, failed: 0 },
      contact: {
        id: contact.id,
        email: user.email,
        unsubscribed: true,
        properties: { banks: 'sampath', setup: '' },
      },
      calls: [`update ${contact.id}`],
    });
  });

  it.each([
    {
      name: 'Resend surely held it subscribed since the person’s latest subscribe: their unsubscribe stands',
      confirmedAt: at(0),
      after: {
        state: 'withdrawn',
        atNewAddress: 'absent',
        last: { source: 'resend', reason: 'unsubscribed' },
      },
    },
    {
      name: 'Nett cannot tell it from its own unsubscribe: the person’s latest choice in Nett stands',
      confirmedAt: undefined,
      after: { state: 'subscribed', atNewAddress: 'subscribed', last: { source: 'settings', reason: null } },
    },
  ])(
    'reads the stored contact before subscribing an account’s new address, unsubscribed at Resend unseen: $name',
    async ({ confirmedAt, after }) => {
      const user = await person('news-sync-missed');
      const resend = fakeResend();
      const old = await resend.upsertContact({
        email: 'old-address@nett.test',
        unsubscribed: true,
        properties: { banks: '', setup: '' },
      });
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, {
          ownerId: user.userId,
          contactId: old.id,
          contactEmail: 'old-address@nett.test',
          syncedState: 'subscribed',
          syncedProperties: { banks: [], setup: [] },
          confirmedAt,
        });
        await tx`insert into nett.news_consents (subscriber_id, owner_id, state, source, consent_version, at)
          values (${id}, ${user.userId}, 'subscribed', 'settings', 'settings-v1', ${at(-HOUR)})`;
        const first = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        const again = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
        const [last] = await tx<{ source: string; reason: string | null }[]>`
          select source, reason from nett.news_consents where subscriber_id = ${id} order by at desc, id desc limit 1`;
        return { synced: first.counts.synced, again: again.counts.claimed, row: await stateOf(tx, id), last };
      });
      expect({
        synced: outcome.synced,
        again: outcome.again,
        state: outcome.row?.state,
        settled: outcome.row?.synced,
        last: outcome.last,
        atNewAddress: flagAt(resend, user.email),
        old: resend.contacts.has(old.id),
      }).toStrictEqual({
        synced: 1,
        again: 0,
        state: after.state,
        settled: true,
        last: after.last,
        atNewAddress: after.atNewAddress,
        // The old address's contact is gone either way: it is no longer the person's address.
        old: false,
      });
    },
  );

  it('makes no contact for a new address after an unsubscribe at Resend the webhook recorded', async () => {
    const user = await person('news-sync-recorded');
    const resend = fakeResend();
    const old = await resend.upsertContact({
      email: 'old-address@nett.test',
      unsubscribed: true,
      properties: { banks: '', setup: '' },
    });
    const outcome = await rolledBack(async (tx) => {
      const id = await subscriber(tx, {
        ownerId: user.userId,
        state: 'withdrawn',
        contactId: old.id,
        contactEmail: 'old-address@nett.test',
        syncedState: 'withdrawn',
      });
      const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      return { counts: result.counts, row: await stateOf(tx, id) };
    });
    expect({
      counts: outcome.counts,
      row: [outcome.row?.state, outcome.row?.synced],
      calls: resend.calls.slice(1),
    }).toStrictEqual({
      counts: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      row: ['withdrawn', true],
      // The new address has no contact to unsubscribe (404: nothing to do); the old one goes.
      calls: [`unsubscribe-email ${user.email}`, `delete ${old.id}`],
    });
  });

  it('leaves one contact at Resend after merging a footer subscription that had its own', async () => {
    const user = await person('news-sync-merge');
    const resend = fakeResend();
    const old = await resend.upsertContact({
      email: 'old-address@nett.test',
      unsubscribed: false,
      properties: { banks: '', setup: '' },
    });
    const footers = await resend.upsertContact({
      email: user.email,
      unsubscribed: false,
      properties: { banks: '', setup: '' },
    });
    const outcome = await rolledBack(async (tx) => {
      const id = await subscriber(tx, {
        ownerId: user.userId,
        contactId: old.id,
        contactEmail: 'old-address@nett.test',
        syncedState: 'subscribed',
        syncedProperties: { banks: [], setup: [] },
        synced: true,
      });
      await subscriber(tx, {
        email: user.email,
        contactId: footers.id,
        contactEmail: user.email,
        syncedState: 'subscribed',
        synced: true,
      });
      await tx`select nett.news_adopt_footer(${user.userId})`;
      const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      return { counts: result.counts, row: await stateOf(tx, id) };
    });
    expect({
      counts: outcome.counts,
      row: [outcome.row?.resend_contact_id, outcome.row?.synced],
      atResend: [...resend.contacts.values()].map((c) => [c.id, c.email, c.unsubscribed]),
    }).toStrictEqual({
      counts: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      row: [footers.id, true],
      atResend: [[footers.id, user.email, false]],
    });
  });

  it.each([
    {
      name: 'the account’s contact was surely subscribed after the footer’s subscribe: their unsubscribe stands',
      footerSubscribed: at(-2 * HOUR),
      after: { state: 'withdrawn', footers: true },
    },
    {
      name: 'the footer subscribed after that: the newer subscribe stands',
      footerSubscribed: at(-HOUR / 2),
      after: { state: 'subscribed', footers: false },
    },
  ])(
    'reads the account’s old contact, unsubscribed at Resend unseen, before a merge subscribes the footer’s: $name',
    async ({ footerSubscribed, after }) => {
      const user = await person('news-sync-merge-unsub');
      const resend = fakeResend();
      const old = await resend.upsertContact({
        email: 'old-address@nett.test',
        unsubscribed: true,
        properties: { banks: '', setup: '' },
      });
      const footers = await resend.upsertContact({
        email: user.email,
        unsubscribed: false,
        properties: { banks: '', setup: '' },
      });
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, {
          ownerId: user.userId,
          contactId: old.id,
          contactEmail: 'old-address@nett.test',
          syncedState: 'subscribed',
          syncedProperties: { banks: [], setup: [] },
          synced: true,
          subscribedAt: at(-3 * HOUR),
          confirmedAt: at(-HOUR),
        });
        await subscriber(tx, {
          email: user.email,
          contactId: footers.id,
          contactEmail: user.email,
          syncedState: 'subscribed',
          synced: true,
          subscribedAt: footerSubscribed,
        });
        await tx`select nett.news_adopt_footer(${user.userId})`;
        const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        return { synced: result.counts.synced, row: await stateOf(tx, id) };
      });
      expect({
        synced: outcome.synced,
        row: [outcome.row?.state, outcome.row?.resend_contact_id, outcome.row?.synced],
        atResend: [...resend.contacts.values()].map((c) => [c.id, c.unsubscribed]),
      }).toStrictEqual({
        synced: 1,
        row: [after.state, footers.id, true],
        // One contact left, the address's: unsubscribed when the person's unsubscribe stands.
        atResend: [[footers.id, after.footers]],
      });
    },
  );
});
