/**
 * Billing's hourly jobs (billing/jobs.ts, D-180, docs/billing.md §4-6), run through the runner.
 *
 * Isolation: every row here lives in 2001 (queued, expired and refreshed then) and every run's
 * clock is in 2001, a year no other file uses, so a claim or a scan here only ever sees this file's
 * rows. Tests in one file run one at a time; each removes its follow-ups when it ends.
 */
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { RevenueCatError } from '../../../src/billing/revenuecat.ts';
import { GIVE_UP_AFTER_MS, billingJobs, retryWaitMs } from '../../../src/billing/jobs.ts';
import type { Sql } from '../../../src/db.ts';
import { queueDeletionFollowup, writeEntitlement } from '../../../src/system.ts';
import { fakeRevenueCat, liveEntitlement } from '../../support/revenuecat-fake.ts';
import type { FakeRevenueCat } from '../../support/revenuecat-fake.ts';
import { createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { HOUR, eventId } from './kit.ts';

const ERA = new Date('2001-02-01T00:00:00.000Z');
const DAY = 24 * HOUR;

function at(ms: number): Date {
  return new Date(ERA.getTime() + ms);
}

interface Followup {
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  given_up_at: Date | null;
}

/**
 * Runs one of billing's jobs at `now`, directly (not through the runner: a run record started in
 * 2001 would be pruned by any real run that starts meanwhile; the runner has its own tests).
 */
async function runBilling(
  store: FakeRevenueCat | null,
  name: 'billing.missed_renewals' | 'billing.revenuecat_deletions' | 'billing.prune_events',
  now: Date,
): Promise<{ outcome: string; counts: Record<string, number> }> {
  const job = billingJobs(store).find((j) => j.name === name);
  if (job === undefined) throw new Error(`no job ${name}`);
  const result = await job.run({
    sql: testSql(),
    now,
    currentTime: () => now,
    hasTime: () => true,
    signal: new AbortController().signal,
  });
  return { outcome: result.outcome ?? 'ok', counts: result.counts };
}

/** A user whose rows go when the test ends, so the next test's scan never sees them. */
async function scanned(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  onTestFinished(async () => deleteTestUsers(user));
  return user;
}

describe('billing’s hourly jobs', () => {
  let admin: Sql;
  const users: TestUser[] = [];
  const subjects: string[] = [];

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = any(${subjects})`;
    await admin.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  /** A follow-up for a user, queued at `when`; `gone` deletes the user first. */
  async function queued(label: string, when: Date, gone: boolean): Promise<string> {
    const user = await createTestUser(label);
    if (gone) await deleteTestUsers(user);
    else users.push(user);
    subjects.push(user.userId);
    await queueDeletionFollowup(testSql(), { kind: 'revenuecat_customer', subject: user.userId }, when);
    return user.userId;
  }

  async function followup(subject: string): Promise<Followup | null> {
    const [row] = await admin<Followup[]>`
      select attempts, next_attempt_at, last_error, given_up_at from nett.deletion_followups
      where kind = 'revenuecat_customer' and subject = ${subject}`;
    return row ?? null;
  }

  describe('billing.revenuecat_deletions', () => {
    it('deletes the customer of an account confirmed gone, and removes the row', async () => {
      const gone = await queued('job-gone', at(0), true);
      const store = fakeRevenueCat();
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(HOUR));
      expect(run).toStrictEqual({
        outcome: 'ok',
        counts: { claimed: 1, deleted: 1, skipped: 0, failed: 0, given_up: 0 },
      });
      expect(store.deletes).toStrictEqual([gone]);
      await expect(followup(gone)).resolves.toBeNull();
    });

    it('skips a person who still exists (a deletion that stopped half way), without counting a failure', async () => {
      const live = await queued('job-live', at(0), false);
      const store = fakeRevenueCat();
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(HOUR));
      expect(run.counts).toMatchObject({ claimed: 1, skipped: 1, deleted: 0, failed: 0 });
      expect(store.deletes).toStrictEqual([]);
      await expect(followup(live)).resolves.toStrictEqual({
        attempts: 0,
        next_attempt_at: at(2 * HOUR),
        last_error: null,
        given_up_at: null,
      });
      await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = ${live}`;
    });

    it('counts a customer RevenueCat no longer has as deleted', async () => {
      const gone = await queued('job-absent', at(0), true);
      const store = fakeRevenueCat();
      store.answerDelete(gone, 'absent');
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(HOUR));
      expect(run.counts).toMatchObject({ deleted: 1 });
      await expect(followup(gone)).resolves.toBeNull();
    });

    it('retries a failure later, with its code, waiting longer each time', async () => {
      const gone = await queued('job-retry', at(0), true);
      const store = fakeRevenueCat();
      store.answerDelete(gone, new RevenueCatError('http', { status: 503 }));
      const first = await runBilling(store, 'billing.revenuecat_deletions', at(HOUR));
      expect(first.counts).toMatchObject({ failed: 1 });
      await expect(followup(gone)).resolves.toMatchObject({
        attempts: 1,
        last_error: 'http_503',
        next_attempt_at: at(2 * HOUR),
      });
      await runBilling(store, 'billing.revenuecat_deletions', at(2 * HOUR));
      await expect(followup(gone)).resolves.toMatchObject({ attempts: 2, next_attempt_at: at(4 * HOUR) });
      store.answerDelete(gone, 'deleted');
      await runBilling(store, 'billing.revenuecat_deletions', at(4 * HOUR));
      await expect(followup(gone)).resolves.toBeNull();
      await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = ${gone}`;
    });

    it('gives up after 7 days without success, keeping the row and its last error for an operator', async () => {
      const gone = await queued('job-give-up', at(0), true);
      const store = fakeRevenueCat();
      store.answerDelete(gone, new RevenueCatError('http', { status: 500 }));
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(GIVE_UP_AFTER_MS));
      expect(run.counts).toMatchObject({ given_up: 1, failed: 0 });
      await expect(followup(gone)).resolves.toMatchObject({
        last_error: 'http_500',
        given_up_at: at(GIVE_UP_AFTER_MS),
      });
      await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = ${gone}`;
    });

    it('gives up a person still there after 7 days (the deletion was abandoned), never deleting them', async () => {
      const live = await queued('job-abandoned', at(0), false);
      const store = fakeRevenueCat();
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(GIVE_UP_AFTER_MS + HOUR));
      expect(run.counts).toMatchObject({ given_up: 1, deleted: 0 });
      expect(store.deletes).toStrictEqual([]);
      await expect(followup(live)).resolves.toMatchObject({ last_error: 'user_present' });
      await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = ${live}`;
    });

    it('stops at RevenueCat’s rate limit, waiting at least as long as it asks', async () => {
      const [a, b] = [await queued('job-rl-a', at(0), true), await queued('job-rl-b', at(1), true)];
      const store = fakeRevenueCat();
      store.answerDelete(a, new RevenueCatError('rate_limited', { status: 429, retryAfterMs: 3 * HOUR }));
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(HOUR));
      expect(run.counts).toMatchObject({ claimed: 2, failed: 1, deleted: 0 });
      expect(store.deletes).toStrictEqual([a]);
      await expect(followup(a)).resolves.toMatchObject({
        next_attempt_at: at(4 * HOUR),
        last_error: 'rate_limited',
      });
      await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = any(${[a, b]})`;
    });

    it('stops at the job’s own budget without counting a failure, leaving the row as it was', async () => {
      const gone = await queued('job-budget', at(0), true);
      const store = fakeRevenueCat();
      store.answerDelete(gone, new RevenueCatError('aborted'));
      const run = await runBilling(store, 'billing.revenuecat_deletions', at(HOUR));
      expect(run.counts).toStrictEqual({ claimed: 1, deleted: 0, skipped: 0, failed: 0, given_up: 0 });
      await expect(followup(gone)).resolves.toMatchObject({
        attempts: 0,
        last_error: null,
        given_up_at: null,
      });
      await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = ${gone}`;
    });

    it('is skipped where the function has no RevenueCat key', async () => {
      const run = await runBilling(null, 'billing.revenuecat_deletions', at(HOUR));
      expect(run).toStrictEqual({ outcome: 'skipped', counts: {} });
    });
  });

  describe('billing.missed_renewals', () => {
    it('reads RevenueCat again for an active renewing row whose expiry passed, and keeps the renewal', async () => {
      const user = await scanned('job-missed');
      await writeEntitlement(testSql(), user.userId, liveEntitlement({ expiresAt: at(-HOUR) }), at(-DAY));
      const store = fakeRevenueCat();
      store.answer(user.userId, liveEntitlement({ expiresAt: at(30 * DAY) }));
      const run = await runBilling(store, 'billing.missed_renewals', ERA);
      expect(run.counts).toStrictEqual({ due: 1, read: 1, changed: 1, failed: 0, gone: 0 });
      const [row] = await testSql()<{ expires_at: Date; refreshed_at: Date }[]>`
        select expires_at, refreshed_at from nett.entitlements where owner_id = ${user.userId}`;
      expect(row).toStrictEqual({ expires_at: at(30 * DAY), refreshed_at: ERA });
    });

    it('stamps each read with the run’s clock, so a webhook that lands meanwhile is never overwritten', async () => {
      const user = await scanned('job-missed-stale');
      await writeEntitlement(testSql(), user.userId, liveEntitlement({ expiresAt: at(-HOUR) }), at(-DAY));
      const store = fakeRevenueCat();
      store.answer(user.userId, null);
      const original = store.getCustomerAccess.bind(store);
      store.getCustomerAccess = async (id, opts) => {
        const answer = await original(id, opts);
        // A renewal webhook, read a second after this one started, wrote first.
        await writeEntitlement(
          testSql(),
          user.userId,
          liveEntitlement({ expiresAt: at(30 * DAY) }),
          at(1000),
        );
        return answer;
      };
      const run = await runBilling(store, 'billing.missed_renewals', ERA);
      expect(run.counts).toStrictEqual({ due: 1, read: 1, changed: 0, failed: 0, gone: 0 });
      const [row] = await testSql()<{ active: boolean; expires_at: Date }[]>`
        select active, expires_at from nett.entitlements where owner_id = ${user.userId}`;
      expect(row).toStrictEqual({ active: true, expires_at: at(30 * DAY) });
    });

    it('counts a RevenueCat failure and leaves the row for the next hour', async () => {
      const user = await scanned('job-missed-fail');
      await writeEntitlement(
        testSql(),
        user.userId,
        liveEntitlement({ expiresAt: at(-2 * DAY) }),
        at(-3 * DAY),
      );
      const store = fakeRevenueCat();
      store.answer(user.userId, new RevenueCatError('timeout'));
      const run = await runBilling(store, 'billing.missed_renewals', at(-DAY));
      expect(run.counts).toStrictEqual({ due: 1, read: 0, changed: 0, failed: 1, gone: 0 });
    });

    it('stops at the job’s own budget without counting a failure', async () => {
      const user = await scanned('job-missed-budget');
      await writeEntitlement(testSql(), user.userId, liveEntitlement({ expiresAt: at(-HOUR) }), at(-DAY));
      const store = fakeRevenueCat();
      store.answer(user.userId, new RevenueCatError('aborted'));
      const run = await runBilling(store, 'billing.missed_renewals', ERA);
      expect(run.counts).toStrictEqual({ due: 1, read: 0, changed: 0, failed: 0, gone: 0 });
    });

    it('is skipped where the function has no RevenueCat key', async () => {
      const run = await runBilling(null, 'billing.missed_renewals', ERA);
      expect(run).toStrictEqual({ outcome: 'skipped', counts: {} });
    });
  });

  describe('billing.prune_events', () => {
    it('deletes webhook events older than 90 days, and keeps newer ones', async () => {
      const [old, recent] = [eventId(), eventId()];
      await testSql()`select nett.billing_event_begin(${old}, 'RENEWAL', 'production', ${at(-91 * DAY)})`;
      await testSql()`select nett.billing_event_begin(${recent}, 'RENEWAL', 'production', ${at(-89 * DAY)})`;
      const run = await runBilling(null, 'billing.prune_events', ERA);
      expect(run.outcome).toBe('ok');
      const kept = await testSql()<{ event_id: string }[]>`
        select event_id from nett.billing_events where event_id in (${old}, ${recent})`;
      expect(kept.map((r) => r.event_id)).toStrictEqual([recent]);
      await testSql()`select nett.billing_event_forget(${recent})`;
    });
  });
});

describe('retryWaitMs', () => {
  it('doubles from an hour to a day', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 12].map((n) => retryWaitMs(n, null) / HOUR)).toStrictEqual([
      1, 2, 4, 8, 16, 24, 24, 24,
    ]);
  });

  it('never waits less than RevenueCat asked', () => {
    const asked = new RevenueCatError('rate_limited', { status: 429, retryAfterMs: 5 * HOUR });
    expect(retryWaitMs(1, asked)).toBe(5 * HOUR);
    expect(retryWaitMs(6, asked)).toBe(24 * HOUR);
  });
});
