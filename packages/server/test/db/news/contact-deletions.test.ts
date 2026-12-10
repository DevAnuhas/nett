/**
 * news.resend_deletions (news/jobs.ts, D-191): the Resend contacts deleted accounts left, deleted
 * only once the account is gone, and never while a subscriber holds the contact again (Resend keeps
 * one contact per address, so the address subscribing again finds the one the account left).
 *
 * Same isolation as jobs.test.ts: a rolled-back admin transaction on a 1990 clock (jobs-kit.ts).
 * Contact ids are random per test: whether a contact is held is read across every subscriber.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { ResendError } from '../../../src/news/resend.ts';
import type { ResendPort } from '../../../src/news/resend.ts';
import { syncSubscriber } from '../../../src/news/sync.ts';
import { fakeResend, resendOutage } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { ERA, at, claimOne, followupsOf, jobDeps, poolOf, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { HOUR, confirmedUser } from './kit.ts';

const NO_PROPERTIES = { banks: '', setup: '' };

/** The account is deleted and its contact's deletion queued, as the trigger does. */
async function deleteAccount(tx: TxSql, user: TestUser, contactId: string): Promise<void> {
  await tx`delete from auth.users where id = ${user.userId}`;
  await tx`select nett.queue_deletion_followup('resend_contact', ${`${user.userId}:${contactId}`}, ${ERA})`;
}

describe('news.resend_deletions', () => {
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

  it('waits while the account exists, and deletes the contact once it is gone', async () => {
    const [staying, leaving] = await Promise.all([person('news-del-stay'), person('news-del-leave')]);
    const resend = fakeResend();
    const kept = await resend.upsertContact({
      email: staying.email,
      unsubscribed: true,
      properties: NO_PROPERTIES,
    });
    const gone = await resend.upsertContact({
      email: leaving.email,
      unsubscribed: true,
      properties: NO_PROPERTIES,
    });
    const outcome = await rolledBack(async (tx) => {
      await tx`select nett.queue_deletion_followup('resend_contact', ${`${staying.userId}:${kept.id}`}, ${ERA})`;
      await deleteAccount(tx, leaving, gone.id);
      const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
      return {
        result,
        staying: await followupsOf(tx, staying.userId),
        leaving: await followupsOf(tx, leaving.userId),
      };
    });
    expect({
      counts: outcome.result.counts,
      staying: outcome.staying,
      leaving: outcome.leaving,
      contacts: [resend.contacts.has(kept.id), resend.contacts.has(gone.id)],
    }).toStrictEqual({
      counts: { claimed: 2, done: 1, already_gone: 0, skipped: 1, failed: 0, given_up: 0 },
      staying: [{ subject: `${staying.userId}:${kept.id}`, attempts: 0, given_up: false }],
      leaving: [],
      contacts: [true, false],
    });
  });

  it('retries a 404 that is not Resend saying not_found, never counting it done', async () => {
    const user = await person('news-del-404');
    const contactId = crypto.randomUUID();
    const resend = fakeResend();
    resend.failNext('delete', new ResendError('http', { status: 404, resendName: null }));
    const outcome = await rolledBack(async (tx) => {
      await deleteAccount(tx, user, contactId);
      const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
      return { counts: result.counts, left: await followupsOf(tx, user.userId) };
    });
    expect(outcome).toStrictEqual({
      counts: { claimed: 1, done: 0, already_gone: 0, skipped: 0, failed: 1, given_up: 0 },
      left: [{ subject: `${user.userId}:${contactId}`, attempts: 1, given_up: false }],
    });
  });

  it('retries after Resend fails, and counts a contact Resend no longer has as already gone', async () => {
    const [failing, missing] = await Promise.all([person('news-del-fail'), person('news-del-missing')]);
    const [failingContact, missingContact] = [crypto.randomUUID(), crypto.randomUUID()];
    const resend = fakeResend();
    resend.failNext('delete', resendOutage());
    const outcome = await rolledBack(async (tx) => {
      await tx`delete from auth.users where id = any(${[failing.userId, missing.userId]}::uuid[])`;
      await tx`select nett.queue_deletion_followup('resend_contact', ${`${failing.userId}:${failingContact}`}, ${ERA})`;
      await tx`select nett.queue_deletion_followup('resend_contact', ${`${missing.userId}:${missingContact}`}, ${at(1000)})`;
      const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
      return {
        result,
        failing: await followupsOf(tx, failing.userId),
        missing: await followupsOf(tx, missing.userId),
      };
    });
    expect(outcome).toStrictEqual({
      result: { counts: { claimed: 2, done: 0, already_gone: 1, skipped: 0, failed: 1, given_up: 0 } },
      failing: [{ subject: `${failing.userId}:${failingContact}`, attempts: 1, given_up: false }],
      missing: [],
    });
  });

  it('leaves a contact a subscriber holds again alone, counting it already gone', async () => {
    const leaving = await person('news-del-held');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: leaving.email,
      unsubscribed: false,
      properties: NO_PROPERTIES,
    });
    const outcome = await rolledBack(async (tx) => {
      await deleteAccount(tx, leaving, contact.id);
      // The address subscribed again in the footer, and its row holds the contact the account left
      // (written straight in: the drop when a sync stores it is the next test's).
      await subscriber(tx, {
        email: leaving.email,
        contactId: contact.id,
        contactEmail: leaving.email,
        syncedState: 'subscribed',
        synced: true,
      });
      const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
      return { counts: result.counts, left: await followupsOf(tx, leaving.userId) };
    });
    expect({
      ...outcome,
      contact: resend.contacts.get(contact.id),
      calls: resend.calls.slice(1),
    }).toStrictEqual({
      counts: { claimed: 1, done: 0, already_gone: 1, skipped: 0, failed: 0, given_up: 0 },
      left: [],
      contact: { id: contact.id, email: leaving.email, unsubscribed: false, properties: NO_PROPERTIES },
      calls: [],
    });
  });

  it('drops the queued deletion when a sync stores the contact again', async () => {
    const leaving = await person('news-del-resubscribed');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: leaving.email,
      unsubscribed: true,
      properties: NO_PROPERTIES,
    });
    const outcome = await rolledBack(async (tx) => {
      await deleteAccount(tx, leaving, contact.id);
      // A footer subscriber for the same address: its sync finds the contact by address.
      const id = await subscriber(tx, { email: leaving.email, welcomeDue: ERA });
      const synced = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      const left = await followupsOf(tx, leaving.userId);
      const deletions = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(2 * HOUR));
      return { synced: synced.counts, left, deletions: deletions.counts, row: await stateOf(tx, id) };
    });
    expect({
      ...outcome,
      row: [outcome.row?.resend_contact_id, outcome.row?.synced],
      contact: resend.contacts.get(contact.id)?.unsubscribed,
    }).toStrictEqual({
      synced: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      left: [],
      deletions: { claimed: 0, done: 0, already_gone: 0, skipped: 0, failed: 0, given_up: 0 },
      row: [contact.id, true],
      contact: false,
    });
  });

  it('makes the contact again for a subscriber that stored it between the check and the delete', async () => {
    const leaving = await person('news-del-race');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: leaving.email,
      unsubscribed: false,
      properties: NO_PROPERTIES,
    });
    const outcome = await rolledBack(async (tx) => {
      const sql = poolOf(tx);
      await deleteAccount(tx, leaving, contact.id);
      // A footer subscriber for the same address, claimed by a sync that finishes while the
      // follow-up's delete is on its way: after the check, before Resend deletes.
      const id = await subscriber(tx, { email: leaving.email, welcomeDue: ERA });
      const claimed = await claimOne(tx, at(HOUR), id);
      const racing: ResendPort = {
        ...resend,
        deleteContact: async (contactId, options) => {
          await syncSubscriber({ sql, resend }, claimed, {
            now: at(HOUR),
            signal: new AbortController().signal,
          });
          return resend.deleteContact(contactId, options);
        },
      };
      const deletions = await runJob(tx, jobDeps(racing), 'news.resend_deletions', at(HOUR));
      const afterDelete = await stateOf(tx, id);
      const synced = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      return {
        deletions: deletions.counts,
        afterDelete,
        synced: synced.counts,
        final: await stateOf(tx, id),
      };
    });
    const madeAgain = resend.contactFor(leaving.email);
    expect({
      deletions: outcome.deletions,
      afterDelete: [
        outcome.afterDelete?.resend_contact_id,
        outcome.afterDelete?.synced,
        outcome.afterDelete?.next_sync_at,
      ],
      synced: outcome.synced,
      final: [outcome.final?.resend_contact_id, outcome.final?.synced],
      madeAgain: [madeAgain?.id === contact.id, madeAgain?.unsubscribed],
    }).toStrictEqual({
      deletions: { claimed: 1, done: 1, already_gone: 0, skipped: 0, failed: 0, given_up: 0 },
      // The deleted contact is still recorded, but the row is due at once…
      afterDelete: [contact.id, false, at(HOUR)],
      // …and its next push finds it gone and makes a new one for the address.
      synced: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      final: [madeAgain?.id, true],
      madeAgain: [false, false],
    });
  });
});
