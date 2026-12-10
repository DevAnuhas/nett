/**
 * The rules every deletion follow-up job shares (D-165, D-180, D-186, D-191), for the jobs that
 * clean up what a deleted account left at a vendor (`nett.deletion_followups`):
 *
 * - A row is acted on only once the auth user is confirmed gone; while the user still exists (a
 *   deletion that stopped half way) it is skipped, not failed, and looked at again an hour later.
 * - A failure is retried after 1, 2, 4, 8 and 16 hours, then daily, never sooner than the vendor
 *   asks; a rate limit ends the run.
 * - A row that has not succeeded within 7 days of being queued is given up: kept with its last error
 *   and counted by the admin panel, for an operator. A subject the kind cannot read is given up at
 *   once (`malformed_subject`): nothing could ever act on it.
 * - The job's own budget running out mid-call is not a failure: the row stays leased and is due
 *   again when the lease ends.
 * - Deferring and giving up touch only the row as claimed (its created_at): one queued again
 *   meanwhile (the person deleted again) starts its own 7 days.
 *
 * One module for every kind: `runFollowups` works through a kind with these rules (billing's
 * `revenuecat_customer`, news's `resend_contact`); `followupNotYet` and `followupRetryWaitMs` are the
 * same rules for a job that keeps its own loop.
 */
import type { ClaimedFollowup, DeletionFollowupKind } from '../system.ts';
import {
  authUserExists,
  claimDeletionFollowups,
  deferDeletionFollowup,
  finishDeletionFollowup,
  giveUpDeletionFollowup,
} from '../system.ts';
import { errorCode } from './runner.ts';
import type { JobContext, JobResult } from './runner.ts';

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

/** One kind of follow-up, as `runFollowups` works through it. `Done` names its successes. */
export interface FollowupWork<Done extends string = 'done'> {
  kind: DeletionFollowupKind;
  /** Rows claimed per run. */
  perRun: number;
  /** Every success `act` can answer, counted from 0 each run (default `['done']`). */
  outcomes?: readonly Done[];
  /** The account whose deletion the subject follows, or null when it is not a subject this kind reads. */
  ownerOf: (subject: string) => string | null;
  /**
   * Removes it at the vendor ("not there" is done too): which success it was. Throws on failure:
   * the error's code is recorded, never its message.
   */
  act: (subject: string, signal: AbortSignal) => Promise<Done>;
  /** The job's own budget ran out mid-call: not a failure. */
  isStop: (error: unknown) => boolean;
  /** How long the vendor asked to wait, from its error (null: it did not say). */
  askedWaitMs: (error: unknown) => number | null;
  /** A rate limit: this run stops after deferring the row. */
  isRateLimited: (error: unknown) => boolean;
}

type Outcome<Done extends string> = Done | 'skipped' | 'failed' | 'given_up' | 'rate_limited' | 'stopped';

async function one<Done extends string>(
  ctx: JobContext,
  work: FollowupWork<Done>,
  row: ClaimedFollowup,
): Promise<Outcome<Done>> {
  const owner = work.ownerOf(row.subject);
  if (owner === null) {
    const followup = { kind: work.kind, subject: row.subject, createdAt: row.createdAt };
    await giveUpDeletionFollowup(ctx.sql, followup, ctx.now, 'malformed_subject');
    return 'given_up';
  }
  // Only once the account is confirmed gone: a deletion that stopped half way leaves a live person.
  if (await authUserExists(ctx.sql, owner)) return followupNotYet(ctx, work.kind, row, null);
  try {
    const done = await work.act(row.subject, ctx.signal);
    await finishDeletionFollowup(ctx.sql, work.kind, row.subject);
    return done;
  } catch (error) {
    if (work.isStop(error)) return 'stopped';
    const failure = { code: errorCode(error), askedMs: work.askedWaitMs(error) ?? 0 };
    const outcome = await followupNotYet(ctx, work.kind, row, failure);
    return work.isRateLimited(error) && outcome === 'failed' ? 'rate_limited' : outcome;
  }
}

/** Claims due rows of the kind and works through them inside the job's budget. Counts only. */
export async function runFollowups<Done extends string = 'done'>(
  ctx: JobContext,
  work: FollowupWork<Done>,
): Promise<JobResult> {
  const rows = await claimDeletionFollowups(ctx.sql, work.kind, ctx.now, work.perRun);
  const counts: Record<string, number> = { claimed: rows.length };
  for (const name of work.outcomes ?? ['done']) counts[name] = 0;
  Object.assign(counts, { skipped: 0, failed: 0, given_up: 0 });
  // A claimed row left untouched (out of time, stopped, rate limited) is due again when its lease ends.
  for (const row of rows) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one vendor call at a time, inside the budget
    const outcome = await one(ctx, work, row);
    if (outcome === 'stopped') break;
    if (outcome === 'rate_limited') {
      counts.failed = (counts.failed ?? 0) + 1;
      break;
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return { counts };
}
