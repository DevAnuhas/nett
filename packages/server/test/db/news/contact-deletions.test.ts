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
import { fakeResend, resendOutage, resendStop } from '../../support/resend-fake.ts';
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

  it('makes a new contact for a subscriber whose push finds the contact while its deletion is on the way', async () => {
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
      // A footer subscriber for the same address, claimed by a sync that runs while the follow-up's
      // delete is on its way: after the check and the tombstone, before Resend deletes.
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
      const synced = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      return { deletions: deletions.counts, synced: synced.counts.claimed, row: await stateOf(tx, id) };
    });
    const madeAgain = resend.contactFor(leaving.email);
    expect({
      ...outcome,
      row: [outcome.row?.resend_contact_id, outcome.row?.synced],
      madeAgain: [madeAgain?.id === contact.id, madeAgain?.unsubscribed],
    }).toStrictEqual({
      // The push found the contact tombstoned, deleted it itself and made a new one, so the
      // follow-up's own delete finds nothing left.
      deletions: { claimed: 1, done: 0, already_gone: 1, skipped: 0, failed: 0, given_up: 0 },
      synced: 0,
      row: [madeAgain?.id, true],
      madeAgain: [false, false],
    });
  });

  it('never settles a push on a contact the deletion removed before the push reported', async () => {
    const leaving = await person('news-del-report');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: leaving.email,
      unsubscribed: false,
      properties: NO_PROPERTIES,
    });
    const outcome = await rolledBack(async (tx) => {
      const sql = poolOf(tx);
      await deleteAccount(tx, leaving, contact.id);
      const id = await subscriber(tx, { email: leaving.email, welcomeDue: ERA });
      // The push reads and upserts the contact the account left; the deletion runs after its upsert
      // landed and before it reports: the push's answer names a contact Resend no longer has.
      const racing: ResendPort = {
        ...resend,
        upsertContact: async (fields, options) => {
          const made = await resend.upsertContact(fields, options);
          await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
          return made;
        },
      };
      const first = await syncSubscriber({ sql, resend: racing }, await claimOne(tx, at(HOUR), id), {
        now: at(HOUR),
        signal: new AbortController().signal,
      });
      const afterFirst = await stateOf(tx, id);
      const synced = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      return { first, afterFirst, synced: synced.counts.synced, row: await stateOf(tx, id) };
    });
    const madeAgain = resend.contactFor(leaving.email);
    expect({
      first: outcome.first,
      afterFirst: [
        outcome.afterFirst?.resend_contact_id,
        outcome.afterFirst?.synced,
        outcome.afterFirst?.next_sync_at,
      ],
      synced: outcome.synced,
      row: [outcome.row?.resend_contact_id, outcome.row?.synced],
      madeAgain: [madeAgain?.id === contact.id, madeAgain?.unsubscribed],
    }).toStrictEqual({
      // Not settled on the deleted contact, and due at once…
      first: 'stale',
      afterFirst: [null, false, at(HOUR)],
      // …so the next push makes a new contact for the address.
      synced: 1,
      row: [madeAgain?.id, true],
      madeAgain: [false, false],
    });
  });

  it('leaves a subscriber that stored the contact unknown when the delete stopped but landed', async () => {
    const leaving = await person('news-del-stopped');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: leaving.email,
      unsubscribed: false,
      properties: NO_PROPERTIES,
    });
    const outcome = await rolledBack(async (tx) => {
      await deleteAccount(tx, leaving, contact.id);
      const id = await subscriber(tx, { email: leaving.email, welcomeDue: ERA });
      // A push stored the contact just before the delete went out (written straight in: settled on
      // it), and the delete lands at Resend though the job's budget stopped the call.
      const racing: ResendPort = {
        ...resend,
        deleteContact: async (contactId, options) => {
          await tx`update nett.news_subscribers set resend_contact_id = ${contactId}, synced_state = 'subscribed',
            synced_revision = revision, next_sync_at = ${at(100 * HOUR)} where id = ${id}`;
          return resend.deleteContact(contactId, options);
        },
      };
      resend.failNext('delete', resendStop(), { landed: true });
      const deletions = await runJob(tx, jobDeps(racing), 'news.resend_deletions', at(HOUR));
      const afterStop = await stateOf(tx, id);
      const synced = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
      return {
        deletions: deletions.counts,
        left: await followupsOf(tx, leaving.userId),
        afterStop,
        synced: synced.counts.synced,
        row: await stateOf(tx, id),
      };
    });
    const madeAgain = resend.contactFor(leaving.email);
    expect({
      deletions: outcome.deletions,
      left: outcome.left,
      afterStop: [
        outcome.afterStop?.resend_contact_id,
        outcome.afterStop?.synced,
        outcome.afterStop?.next_sync_at,
      ],
      synced: outcome.synced,
      row: [outcome.row?.resend_contact_id, outcome.row?.synced],
      madeAgain: [madeAgain?.id === contact.id, madeAgain?.unsubscribed],
    }).toStrictEqual({
      // Stopped: neither done nor failed, and the follow-up stays for the next run.
      deletions: { claimed: 1, done: 0, already_gone: 0, skipped: 0, failed: 0, given_up: 0 },
      left: [{ subject: `${leaving.userId}:${contact.id}`, attempts: 0, given_up: false }],
      // The contact it stored may be gone: unknown, due at once, and its next push makes a new one.
      afterStop: [null, false, at(HOUR)],
      synced: 1,
      row: [madeAgain?.id, true],
      madeAgain: [false, false],
    });
  });
});
