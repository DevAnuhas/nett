/**
 * Overlapping pushes of one subscriber (news/sync.ts, news_finish_sync, D-188): a change ends the
 * hourly job's lease, so a confirmation's or an unsubscribe's own sync can run beside the job's, and
 * Resend holds whichever landed last. Every report of a push (finished, failed or stopped) and every
 * change of the state moves the row's sync epoch; a push is recorded as what Resend holds only when
 * nothing moved it since its claim, and any other report leaves the row unknown and due for a full
 * push by address (docs/email.md, the sync's contract). Same isolation as jobs.test.ts: a
 * rolled-back admin transaction on a 1990 clock.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import type { NewsContactRow } from '../../../src/news/system.ts';
import type { ResendPort } from '../../../src/news/resend.ts';
import { syncSubscriber } from '../../../src/news/sync.ts';
import type { SyncOutcome } from '../../../src/news/sync.ts';
import { fakeResend, resendOutage } from '../../support/resend-fake.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { at, claimOne, jobDeps, poolOf, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { HOUR, confirmedUser } from './kit.ts';

/** A Resend whose contact deletion, once done, waits for `release`: a push held before it finishes. */
function heldAfterDelete(resend: FakeResend): {
  resend: ResendPort;
  deleted: Promise<void>;
  release: () => void;
} {
  const tellDeleted: (() => void)[] = [];
  const opens: (() => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- settles once the held push has deleted the contact
  const deleted = new Promise<void>((resolve) => {
    tellDeleted.push(resolve);
  });
  // oxlint-disable-next-line promise/avoid-new -- released by the test, once the other push finished
  const gate = new Promise<void>((resolve) => {
    opens.push(resolve);
  });
  return {
    resend: {
      ...resend,
      deleteContact: async (id, options) => {
        const result = await resend.deleteContact(id, options);
        for (const tell of tellDeleted) tell();
        await gate;
        return result;
      },
    },
    deleted,
    release: () => {
      for (const open of opens) open();
    },
  };
}

/** A Resend whose first unsubscribe waits for `first` to run: another push overtaking it. */
function overtakenOnce(resend: FakeResend, first: () => Promise<unknown>): ResendPort {
  let overtaken = false;
  return {
    ...resend,
    unsubscribeByEmail: async (email, options) => {
      if (!overtaken) {
        overtaken = true;
        await first();
      }
      return resend.unsubscribeByEmail(email, options);
    },
  };
}

/** A Resend whose first subscribe, once applied, waits for `then` to run: another push lands on top. */
function landedOnTopOnce(resend: FakeResend, then: () => Promise<unknown>): ResendPort {
  let landed = false;
  return {
    ...resend,
    upsertContact: async (fields, options) => {
      const done = await resend.upsertContact(fields, options);
      if (!landed) {
        landed = true;
        await then();
      }
      return done;
    },
  };
}

/** The person's choice, as Settings (a subscribe) or the unsubscribe link (a withdrawal) records it. */
async function recordChoice(
  tx: TxSql,
  id: string,
  state: 'subscribed' | 'withdrawn',
  when: Date,
): Promise<void> {
  const source = state === 'subscribed' ? 'settings' : 'unsubscribe_link';
  const version = state === 'subscribed' ? 'settings-v1' : null;
  await tx`select nett.news_record(${id}, ${state}, ${source}, ${version}, null, ${when}, false)`;
}

/** Two claims of one subscriber, the job's (older) and the unsubscribe's (newer), and when each pushes. */
interface Race {
  sql: Sql;
  resend: FakeResend;
  job: NewsContactRow;
  unsubscribe: NewsContactRow;
}

/** The two outcomes, in finishing order. */
type Finishes = (race: Race) => Promise<{ job: SyncOutcome; unsubscribe: SyncOutcome }>;

const { signal: openSignal } = new AbortController();

/**
 * The job's replacement (C1 → C2) pushes first, so the unsubscribe's update of C1 finds it gone;
 * which of the two finishes first is what each order varies.
 */
const REPLACE_ORDERS: Record<'job_first' | 'unsubscribe_first', Finishes> = {
  job_first: async ({ sql, resend, job, unsubscribe }) => {
    const jobDone = await syncSubscriber({ sql, resend }, job, {
      now: at(HOUR + 120_000),
      signal: openSignal,
    });
    const unsubscribeDone = await syncSubscriber({ sql, resend }, unsubscribe, {
      now: at(HOUR + 180_000),
      signal: openSignal,
    });
    return { job: jobDone, unsubscribe: unsubscribeDone };
  },
  unsubscribe_first: async ({ sql, resend, job, unsubscribe }) => {
    const held = heldAfterDelete(resend);
    const jobPush = syncSubscriber({ sql, resend: held.resend }, job, {
      now: at(HOUR + 180_000),
      signal: openSignal,
    });
    await held.deleted;
    const unsubscribeDone = await syncSubscriber({ sql, resend }, unsubscribe, {
      now: at(HOUR + 120_000),
      signal: openSignal,
    });
    held.release();
    return { job: await jobPush, unsubscribe: unsubscribeDone };
  },
};
describe('news sync: overlapping pushes', () => {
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
      next: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      // …and the next sync put the newest state back.
      final: ['withdrawn', true],
      contact: true,
    });
  });

  it('pushes the whole state again when the older claim finishes first and the newer one second', async () => {
    const user = await person('news-sync-mirror');
    const resend = fakeResend();
    const contact = await resend.upsertContact({
      email: user.email,
      unsubscribed: true,
      properties: { banks: '', setup: '' },
    });
    const outcome = await rolledBack(async (tx) => {
      const sql = poolOf(tx);
      const id = await subscriber(tx, {
        ownerId: user.userId,
        state: 'withdrawn',
        contactId: contact.id,
        contactEmail: user.email,
        syncedState: 'withdrawn',
        synced: true,
      });
      // The person subscribes again and the hourly job claims it (older)…
      await tx`select nett.news_record(${id}, 'subscribed', 'settings', 'settings-v1', null, ${at(HOUR)}, false)`;
      const older = await claimOne(tx, at(HOUR), id);
      // …then unsubscribes by the link, which ends the lease, and the unsubscribe's sync claims (newer).
      await tx`select nett.news_record(${id}, 'withdrawn', 'unsubscribe_link', null, null, ${at(HOUR + 60_000)}, false)`;
      const newer = await claimOne(tx, at(HOUR + 60_000), id);
      // The older push lands and finishes first: it re-subscribes the contact at Resend…
      const first = await syncSubscriber({ sql, resend }, older, {
        now: at(HOUR + 120_000),
        signal: openSignal,
      });
      const afterOlder = resend.contacts.get(contact.id)?.unsubscribed;
      // …then the newer one unsubscribes the address and finishes.
      const second = await syncSubscriber({ sql, resend }, newer, {
        now: at(HOUR + 180_000),
        signal: openSignal,
      });
      const row = await stateOf(tx, id);
      const next = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      return { first, afterOlder, second, row, next: next.counts, final: await stateOf(tx, id) };
    });
    expect({
      pushed: [outcome.first, outcome.second],
      afterOlder: outcome.afterOlder,
      dueAgain: [outcome.row?.synced, outcome.row?.next_sync_at],
      next: outcome.next,
      final: [outcome.final?.state, outcome.final?.synced],
      contact: resend.contacts.get(contact.id)?.unsubscribed,
      calls: resend.calls.slice(1),
    }).toStrictEqual({
      // The unsubscribe moved the epoch after the older claim, and the older report moved it after
      // the newer claim: neither is recorded as what Resend holds…
      pushed: ['stale', 'stale'],
      afterOlder: false,
      // …so the row is due at once, from the first report…
      dueAgain: [false, at(HOUR + 120_000)],
      next: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      // …and the next push sends the whole state by address: the contact is unsubscribed again.
      final: ['withdrawn', true],
      contact: true,
      calls: [
        `get-email ${user.email}`,
        `upsert ${user.email}`,
        `unsubscribe-email ${user.email}`,
        `unsubscribe-email ${user.email}`,
      ],
    });
  });

  it.each([
    { order: 'job_first' as const, finished: { job: 'stale', unsubscribe: 'stale' } },
    { order: 'unsubscribe_first' as const, finished: { job: 'stale', unsubscribe: 'synced' } },
  ])(
    'leaves one contact, unsubscribed, when a new address’s push and an unsubscribe overlap ($order)',
    async ({ order, finished }) => {
      const user = await person(`news-sync-replace-${order}`);
      const resend = fakeResend();
      const replaced = await resend.upsertContact({
        email: 'old-address@nett.test',
        unsubscribed: false,
        properties: { banks: '', setup: '' },
      });
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, {
          ownerId: user.userId,
          contactId: replaced.id,
          contactEmail: 'old-address@nett.test',
          syncedState: 'subscribed',
          syncedProperties: { banks: [], setup: [] },
        });
        // The job claims the changed address (a full push by the new address), then the person
        // unsubscribes (the epoch moves: the job's push can no longer settle) and the unsubscribe's
        // sync claims too.
        const job = await claimOne(tx, at(HOUR), id);
        await tx`select nett.news_record(${id}, 'withdrawn', 'unsubscribe_link', null, null, ${at(HOUR + 60_000)}, false)`;
        const unsubscribe = await claimOne(tx, at(HOUR + 60_000), id);
        const done = await REPLACE_ORDERS[order]({ sql: poolOf(tx), resend, job, unsubscribe });
        const row = await stateOf(tx, id);
        const next = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
        return { done, row, next: next.counts, final: await stateOf(tx, id) };
      });
      const replacement = resend.contactFor(user.email);
      expect({
        done: outcome.done,
        row: [outcome.row?.resend_contact_id, outcome.row?.synced],
        next: outcome.next,
        final: [outcome.final?.state, outcome.final?.synced, outcome.final?.resend_contact_id],
        atResend: [...resend.contacts.values()].map((c) => [c.email, c.unsubscribed]),
      }).toStrictEqual({
        done: finished,
        // Whichever finished second, the new address's contact is stored and the row is due…
        row: [replacement?.id, false],
        next: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
        // …and the next push unsubscribes it: no contact is left subscribed for a withdrawn person.
        final: ['withdrawn', true, replacement?.id],
        atResend: [[user.email, true]],
      });
    },
  );

  it('leaves the row due at once when a push fails after another push finished', async () => {
    const user = await person('news-sync-failed-late');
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
        syncedState: 'subscribed',
        syncedProperties: { banks: [], setup: [] },
        synced: true,
      });
      await tx`select nett.news_record(${id}, 'withdrawn', 'unsubscribe_link', null, null, ${at(HOUR)}, false)`;
      const older = await claimOne(tx, at(HOUR), id);
      await tx`select nett.news_record(${id}, 'subscribed', 'settings', 'settings-v1', null, ${at(HOUR + 60_000)}, false)`;
      const newer = await claimOne(tx, at(HOUR + 60_000), id);
      const first = await syncSubscriber({ sql, resend }, newer, {
        now: at(HOUR + 120_000),
        signal: openSignal,
      });
      // The older push's answer is lost: it may have landed after the newer one.
      resend.failNext('unsubscribe-email', resendOutage(), { landed: true });
      const second = await syncSubscriber({ sql, resend }, older, {
        now: at(HOUR + 180_000),
        signal: openSignal,
      });
      return { first, second, row: await stateOf(tx, id) };
    });
    expect({
      pushed: [outcome.first, outcome.second],
      row: [outcome.row?.synced, outcome.row?.next_sync_at, outcome.row?.sync_attempts],
    }).toStrictEqual({
      pushed: ['synced', 'failed'],
      // Unknown, so due for a full push once its lost request surely finished (2 minutes after its
      // report), and not counted as a failed try of its own.
      row: [false, at(HOUR + 300_000), 0],
    });
  });

  it('pushes a row it found stale once more in the same run', async () => {
    const user = await person('news-sync-same-run');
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
        syncedState: 'subscribed',
        syncedProperties: { banks: [], setup: [] },
        synced: true,
      });
      await tx`select nett.news_record(${id}, 'withdrawn', 'unsubscribe_link', null, null, ${at(HOUR)}, false)`;
      // While the job's unsubscribe is on its way, the person subscribes again in Settings and that
      // sync finishes first: the job's push lands last and finds the row stale.
      const overtaking = overtakenOnce(resend, async () => {
        await tx`select nett.news_record(${id}, 'subscribed', 'settings', 'settings-v1', null, ${at(HOUR + 1000)}, false)`;
        const newer = await claimOne(tx, at(HOUR + 1000), id);
        return syncSubscriber({ sql, resend }, newer, { now: at(HOUR + 1000), signal: openSignal });
      });
      const result = await runJob(tx, jobDeps(overtaking), 'news.sync_contacts', at(HOUR + 2000));
      return { counts: result.counts, row: await stateOf(tx, id) };
    });
    expect({
      counts: outcome.counts,
      row: [outcome.row?.state, outcome.row?.synced],
      contact: resend.contacts.get(contact.id)?.unsubscribed,
    }).toStrictEqual({
      // Claimed twice: once stale, then pushed again with the whole state, in the same run.
      counts: { properties: 0, claimed: 2, synced: 1, stale: 1, gone: 0, failed: 0 },
      row: ['subscribed', true],
      contact: false,
    });
  });

  it('leaves the row due when a push claimed after another’s finish reports after a third push landed on it', async () => {
    const user = await person('news-sync-three-way');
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
        syncedState: 'subscribed',
        syncedProperties: { banks: [], setup: [] },
        synced: true,
      });
      const record = async (state: 'subscribed' | 'withdrawn', ms: number): Promise<void> =>
        recordChoice(tx, id, state, at(ms));
      const reports: SyncOutcome[] = [];
      const push = async (row: NewsContactRow, ms: number, port: ResendPort = resend): Promise<void> => {
        reports.push(await syncSubscriber({ sql, resend: port }, row, { now: at(ms), signal: openSignal }));
      };
      // A: the person unsubscribes and a push claims it.
      await record('withdrawn', HOUR);
      const a = await claimOne(tx, at(HOUR), id);
      // B: they subscribe and unsubscribe again (each ends the lease) and a second push claims it.
      await record('subscribed', HOUR + 1000);
      await record('withdrawn', HOUR + 2000);
      const b = await claimOne(tx, at(HOUR + 2000), id);
      // A lands and finishes; then they subscribe again and a third push, C, claims it.
      await push(a, HOUR + 3000);
      await record('subscribed', HOUR + 4000);
      const c = await claimOne(tx, at(HOUR + 4000), id);
      // C lands; B lands on top of it (unsubscribing the contact) and reports; then C reports.
      await push(
        c,
        HOUR + 6000,
        landedOnTopOnce(resend, async () => push(b, HOUR + 5000)),
      );
      const row = await stateOf(tx, id);
      const next = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(2 * HOUR));
      return { reports, row, next: next.counts, final: await stateOf(tx, id) };
    });
    expect({
      reports: outcome.reports,
      dueAgain: outcome.row?.synced,
      next: outcome.next,
      final: [outcome.final?.state, outcome.final?.synced],
      contact: resend.contacts.get(contact.id)?.unsubscribed,
    }).toStrictEqual({
      // A, B and C each report after the epoch moved (a change or another report since its claim).
      reports: ['stale', 'stale', 'stale'],
      dueAgain: false,
      next: { properties: 0, claimed: 1, synced: 1, stale: 0, gone: 0, failed: 0 },
      // The next push sends the whole state: the person subscribed last, so the contact is again.
      // B's late unsubscribe was Nett's own (its withdrawal's report doubts), never taken for the person's.
      final: ['subscribed', true],
      contact: false,
    });
  });
});
