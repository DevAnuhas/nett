/**
 * What the sync pushes to Resend (news/sync.ts, D-188): only what changed, never undoing an
 * unsubscribe made at Resend, one contact per address after a merge. Overlapping pushes:
 * sync-overlap.test.ts. Same isolation as jobs.test.ts: a rolled-back admin transaction on a 1990
 * clock (jobs-kit.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { at, jobDeps, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { HOUR, confirmedUser } from './kit.ts';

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

  it('records an unsubscribe made at Resend that Nett missed, and moves to the new address unsubscribed', async () => {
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
      });
      const first = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      const again = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      const [last] = await tx<{ source: string; reason: string | null }[]>`
        select source, reason from nett.news_consents where subscriber_id = ${id} order by at desc, id desc limit 1`;
      return { first: first.counts, again: again.counts, row: await stateOf(tx, id), last };
    });
    expect({
      first: outcome.first,
      again: outcome.again,
      state: [outcome.row?.state, outcome.row?.synced, outcome.row?.resend_contact_id],
      last: outcome.last,
      calls: resend.calls.slice(1),
      newContact: {
        unsubscribed: resend.contactFor(user.email)?.unsubscribed,
        old: resend.contacts.has(old.id),
      },
    }).toStrictEqual({
      first: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      // The withdrawal it recorded is already what Resend holds: nothing is pushed for it.
      again: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      state: ['withdrawn', true, resend.contactFor(user.email)?.id],
      last: { source: 'resend', reason: 'unsubscribed' },
      calls: [`get ${old.id}`, `upsert ${user.email}`, `delete ${old.id}`],
      // One contact, for the address now, unsubscribed: nobody is re-subscribed by a routine sync.
      newContact: { unsubscribed: true, old: false },
    });
  });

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
      calls: [],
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

  it('leaves no contact subscribed after a merge when the account’s old contact was unsubscribed at Resend', async () => {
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
      row: [outcome.row?.state, outcome.row?.resend_contact_id],
      atResend: [...resend.contacts.values()].map((c) => [c.id, c.unsubscribed]),
    }).toStrictEqual({
      counts: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      row: ['withdrawn', footers.id],
      atResend: [[footers.id, true]],
    });
  });
});
