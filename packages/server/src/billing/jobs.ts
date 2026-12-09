/**
 * Billing's hourly jobs (docs/billing.md §4-6, D-180), registered with the `jobs` function's runner:
 *
 * - billing.missed_renewals: rows that say active and renewing but whose expiry passed (a renewal
 *   the webhook missed) are read from RevenueCat again, so nobody stays locked out past the hour.
 * - billing.revenuecat_deletions: the RevenueCat customers deleted accounts left (D-155). A row is
 *   acted on only once the auth user is confirmed gone; while the user still exists it is skipped
 *   (a stopped deletion must never delete a live person's customer). A failure is retried with a
 *   growing wait; after 7 days without success the row is given up, kept and counted for an operator.
 * - billing.prune_events: webhook events and daily counters older than 90 days go.
 *
 * Counts only, never an id. The RevenueCat jobs are `skipped` where the function has no key.
 */
import type { StoreEntitlement } from '@nett/core/billing.ts';
import type { Job, JobContext, JobResult } from '../jobs/runner.ts';
import { errorCode } from '../jobs/runner.ts';
import {
  authUserExists,
  claimDeletionFollowups,
  deferDeletionFollowup,
  finishDeletionFollowup,
  giveUpDeletionFollowup,
  listMissedRenewals,
  pruneBilling,
  recordBillingReadError,
  writeEntitlement,
} from '../system.ts';
import type { ClaimedFollowup } from '../system.ts';
import { RevenueCatError } from './revenuecat.ts';
import type { RevenueCatPort } from './revenuecat.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Rows re-read per run (RevenueCat allows 480 customer reads a minute). */
export const MISSED_RENEWALS_PER_RUN = 100;
/** Customers deleted per run. */
export const DELETIONS_PER_RUN = 50;
/** A follow-up that has not succeeded within this is given up (kept, counted). */
export const GIVE_UP_AFTER_MS = 7 * DAY_MS;
/** How long billing_events and the daily counters are kept (billing.md §3). */
export const EVENTS_KEPT_MS = 90 * DAY_MS;

const NOT_CONFIGURED: JobResult = { outcome: 'skipped', counts: {}, error: 'not_configured' };

function sqlCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' ? code : null;
}

function isRateLimited(error: unknown): boolean {
  return error instanceof RevenueCatError && error.failure === 'rate_limited';
}

/**
 * The wait before try `attempts + 1`, after `attempts` failures: 1, 2, 4, 8, 16 hours, then a day;
 * never shorter than RevenueCat asked for.
 */
export function retryWaitMs(attempts: number, error: unknown): number {
  const backoff = Math.min(2 ** Math.max(0, attempts - 1), 24) * HOUR_MS;
  const asked = error instanceof RevenueCatError ? (error.retryAfterMs ?? 0) : 0;
  return Math.max(backoff, asked);
}

type ReadOutcome = 'changed' | 'unchanged' | 'failed' | 'gone' | 'rate_limited';

/** The time now on the run's clock, for stamping a read (D-164). */
function readTime(ctx: JobContext): Date {
  return ctx.currentTime?.() ?? new Date();
}

/**
 * RevenueCat's answer for the owner and when the read started, or why there is none (counted as a
 * read error).
 */
async function readOwner(
  ctx: JobContext,
  port: RevenueCatPort,
  owner: string,
): Promise<{ answer: StoreEntitlement | null; readAt: Date } | 'failed' | 'rate_limited'> {
  const readAt = readTime(ctx);
  try {
    return { answer: await port.getCustomerAccess(owner, { signal: ctx.signal }), readAt };
  } catch (error) {
    await recordBillingReadError(ctx.sql, ctx.now).catch(() => null);
    return isRateLimited(error) ? 'rate_limited' : 'failed';
  }
}

/** One re-read: RevenueCat's answer replaces the row; a failure is counted, never thrown. */
async function reread(ctx: JobContext, port: RevenueCatPort, owner: string): Promise<ReadOutcome> {
  const read = await readOwner(ctx, port, owner);
  if (read === 'failed' || read === 'rate_limited') return read;
  const { answer, readAt } = read;
  try {
    return (await writeEntitlement(ctx.sql, owner, answer, readAt)) ? 'changed' : 'unchanged';
  } catch (error) {
    // The account went, or became the demo, since the list was read.
    if (sqlCode(error) === '23503' || sqlCode(error) === '42501') return 'gone';
    throw error;
  }
}

async function missedRenewals(ctx: JobContext, port: RevenueCatPort): Promise<JobResult> {
  const owners = await listMissedRenewals(ctx.sql, ctx.now, MISSED_RENEWALS_PER_RUN);
  const counts = { due: owners.length, read: 0, changed: 0, failed: 0, gone: 0 };
  for (const owner of owners) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one customer at a time, inside the budget
    const outcome = await reread(ctx, port, owner);
    if (outcome === 'rate_limited') {
      counts.failed += 1;
      break;
    }
    if (outcome === 'changed' || outcome === 'unchanged') counts.read += 1;
    if (outcome === 'changed') counts.changed += 1;
    if (outcome === 'failed') counts.failed += 1;
    if (outcome === 'gone') counts.gone += 1;
  }
  return { counts };
}

type DeletionOutcome = 'deleted' | 'skipped' | 'failed' | 'given_up' | 'rate_limited';

/** Not done this time: due again later, or given up once 7 days have passed since it was queued. */
async function notYet(
  ctx: JobContext,
  row: ClaimedFollowup,
  failure: { error: unknown } | null,
): Promise<'skipped' | 'failed' | 'given_up'> {
  const followup = { kind: 'revenuecat_customer' as const, subject: row.subject };
  const code = failure === null ? 'user_present' : errorCode(failure.error);
  if (ctx.now.getTime() - row.createdAt.getTime() >= GIVE_UP_AFTER_MS) {
    await giveUpDeletionFollowup(ctx.sql, followup, ctx.now, code);
    return 'given_up';
  }
  if (failure === null) {
    await deferDeletionFollowup(ctx.sql, followup, new Date(ctx.now.getTime() + HOUR_MS), null);
    return 'skipped';
  }
  const wait = retryWaitMs(row.attempts + 1, failure.error);
  await deferDeletionFollowup(ctx.sql, followup, new Date(ctx.now.getTime() + wait), code);
  return 'failed';
}

async function deleteOne(
  ctx: JobContext,
  port: RevenueCatPort,
  row: ClaimedFollowup,
): Promise<DeletionOutcome> {
  // Only once the account is confirmed gone: a deletion that stopped half way leaves a live person.
  if (await authUserExists(ctx.sql, row.subject)) return notYet(ctx, row, null);
  try {
    await port.deleteCustomer(row.subject, { signal: ctx.signal });
  } catch (error) {
    const outcome = await notYet(ctx, row, { error });
    return isRateLimited(error) && outcome === 'failed' ? 'rate_limited' : outcome;
  }
  await finishDeletionFollowup(ctx.sql, 'revenuecat_customer', row.subject);
  return 'deleted';
}

async function revenueCatDeletions(ctx: JobContext, port: RevenueCatPort): Promise<JobResult> {
  const rows = await claimDeletionFollowups(ctx.sql, 'revenuecat_customer', ctx.now, DELETIONS_PER_RUN);
  const counts = { claimed: rows.length, deleted: 0, skipped: 0, failed: 0, given_up: 0 };
  // A claimed row left untouched (out of time, rate limited) is due again when its lease ends.
  for (const row of rows) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one customer at a time, inside the budget
    const outcome = await deleteOne(ctx, port, row);
    if (outcome === 'rate_limited') {
      counts.failed += 1;
      break;
    }
    counts[outcome] += 1;
  }
  return { counts };
}

async function pruneEvents(ctx: JobContext): Promise<JobResult> {
  const events = await pruneBilling(ctx.sql, new Date(ctx.now.getTime() - EVENTS_KEPT_MS));
  return { counts: { events } };
}

/** Billing's jobs for the runner. Without a RevenueCat key the two RevenueCat jobs are skipped. */
export function billingJobs(port: RevenueCatPort | null): Job[] {
  return [
    {
      name: 'billing.missed_renewals',
      run: async (ctx) => (port === null ? NOT_CONFIGURED : missedRenewals(ctx, port)),
    },
    {
      name: 'billing.revenuecat_deletions',
      run: async (ctx) => (port === null ? NOT_CONFIGURED : revenueCatDeletions(ctx, port)),
    },
    { name: 'billing.prune_events', run: pruneEvents },
  ];
}
