/**
 * The sync's ordering rules (news/sync.ts, news_finish_sync): what happens when two pushes of one
 * subscriber overlap. Same isolation as jobs.test.ts: a rolled-back admin transaction on a 1990
 * clock (jobs-kit.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { syncSubscriber } from '../../../src/news/sync.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { at, claimOne, jobDeps, poolOf, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { HOUR, confirmedUser } from './kit.ts';

describe('news sync ordering', () => {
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

  it('pushes the newest state again when an older push lands after a newer one finished', async () => {
    const user = await person('news-job-stale');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: user.email,
      unsubscribed: false,
      properties: { banks: '', setup: '' },
    });
    const outcome = await rolledBack(async (tx) => {
      const sql = poolOf(tx);
      const id = await subscriber(tx, {
        ownerId: user.userId,
        contactId: contact.id,
        contactEmail: user.email,
      });
      const { signal } = new AbortController();
      // The hourly job claims the subscribed state (revision 2)…
      const older = await claimOne(tx, at(HOUR), id);
      // …the person unsubscribes (revision 3), which ends the lease, and the unsubscribe's own
      // sync pushes it and finishes first…
      await tx`select nett.news_record(${id}, 'withdrawn', 'unsubscribe_link', null, null, ${at(HOUR + 60_000)}, false)`;
      const newer = await claimOne(tx, at(HOUR + 120_000), id);
      const pushedNewer = await syncSubscriber({ sql, resend }, newer, { now: at(HOUR + 120_000), signal });
      const afterNewer = resend.contacts.get(contact.id)?.unsubscribed;
      // …then the job's older push lands on top of it at Resend.
      const pushedOlder = await syncSubscriber({ sql, resend }, older, { now: at(HOUR + 180_000), signal });
      const afterOlder = resend.contacts.get(contact.id)?.unsubscribed;
      const row = await stateOf(tx, id);
      const next = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      return { pushedNewer, afterNewer, pushedOlder, afterOlder, row, next, final: await stateOf(tx, id) };
    });
    expect({
      pushed: [outcome.pushedNewer, outcome.pushedOlder],
      atResend: [outcome.afterNewer, outcome.afterOlder],
      dueAgain: [outcome.row?.synced, outcome.row?.next_sync_at],
      next: outcome.next.counts,
      final: [outcome.final?.state, outcome.final?.synced],
      contact: resend.contacts.get(contact.id)?.unsubscribed,
    }).toStrictEqual({
      pushed: ['synced', 'stale'],
      // The older push wrongly re-subscribed the contact…
      atResend: [true, false],
      // …so the row was due again at once…
      dueAgain: [false, at(HOUR + 180_000)],
      next: { claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      // …and the next sync put the newest state back.
      final: ['withdrawn', true],
      contact: true,
    });
  });
});
