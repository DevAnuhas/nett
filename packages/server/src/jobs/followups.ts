/**
 * The rules every deletion follow-up job shares (D-165, D-180, D-186), for the jobs that clean up
 * what a deleted account left at a vendor:
 *
 * - A row is acted on only once the auth user is confirmed gone; while the user still exists (a
 *   deletion that stopped half way) it is skipped, not failed, and looked at again an hour later.
 * - A failure is retried after 1, 2, 4, 8 and 16 hours, then daily, never sooner than the vendor
 *   asks.
 * - A row that has not succeeded within 7 days of being queued is given up: kept with its last error
 *   and counted by the admin panel, for an operator.
 * - Deferring and giving up touch only the row as claimed (its created_at): one queued again
 *   meanwhile (the person deleted again) starts its own 7 days.
 *
 * Billing's RevenueCat job (billing/jobs.ts) predates this module and keeps its own copy of the same
 * rules; new follow-up kinds use these.
 */
import type { ClaimedFollowup, DeletionFollowupKind } from '../system.ts';
import { deferDeletionFollowup, giveUpDeletionFollowup } from '../system.ts';
import type { JobContext } from './runner.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A follow-up that has not succeeded within this of being queued is given up (kept, counted). */
export const FOLLOWUP_GIVE_UP_AFTER_MS = 7 * DAY_MS;
/** How long a row whose user still exists waits before it is looked at again. */
export const FOLLOWUP_SKIP_WAIT_MS = HOUR_MS;

/**
 * The wait before try `attempts + 1`, after `attempts` failures: 1, 2, 4, 8, 16 hours, then a day;
 * never shorter than the vendor asked (`askedMs`).
 */
export function followupRetryWaitMs(attempts: number, askedMs = 0): number {
  const backoff = Math.min(2 ** Math.max(0, attempts - 1), 24) * HOUR_MS;
  return Math.max(backoff, askedMs);
}

/** Why a claimed row was not done this time: a code (never a message), and the vendor's own wait. */
export interface FollowupFailure {
  code: string;
  askedMs?: number;
}

/**
 * A claimed row not done this time. `failure` null: the user still exists (a skip, not a failure).
 * Due again later, or given up once 7 days have passed since it was queued.
 */
export async function followupNotYet(
  ctx: JobContext,
  kind: DeletionFollowupKind,
  row: ClaimedFollowup,
  failure: FollowupFailure | null,
): Promise<'skipped' | 'failed' | 'given_up'> {
  const followup = { kind, subject: row.subject, createdAt: row.createdAt };
  if (ctx.now.getTime() - row.createdAt.getTime() >= FOLLOWUP_GIVE_UP_AFTER_MS) {
    await giveUpDeletionFollowup(ctx.sql, followup, ctx.now, failure?.code ?? 'user_present');
    return 'given_up';
  }
  if (failure === null) {
    await deferDeletionFollowup(ctx.sql, followup, new Date(ctx.now.getTime() + FOLLOWUP_SKIP_WAIT_MS), null);
    return 'skipped';
  }
  const wait = followupRetryWaitMs(row.attempts + 1, failure.askedMs);
  await deferDeletionFollowup(ctx.sql, followup, new Date(ctx.now.getTime() + wait), failure.code);
  return 'failed';
}
