/**
 * Working through one kind of `nett.deletion_followups` (D-180) in an hourly job: what an account
 * deletion left at a vendor. The rules every kind keeps (D-165, D-186):
 *
 * - A row is acted on only once its account is confirmed gone (nett.auth_user_exists): a deletion
 *   that stopped half way leaves a live person, whose vendor data must never be removed. Such a row
 *   is skipped (not a failure) and looked at again an hour later.
 * - A vendor failure is retried after 1, 2, 4, 8 and 16 hours, then daily, never sooner than the
 *   vendor asked; a rate limit ends the run. A row not done within 7 days of being queued is given
 *   up: kept with its last error, for an operator.
 * - The job's own budget running out mid-call is not a failure: the row stays leased and is due
 *   again when the lease ends. A subject the kind cannot read is given up at once.
 * - Deferring and giving up touch only the row as claimed (its created_at): one queued again
 *   meanwhile starts over.
 *
 * TODO(owner): billing's revenuecat_customer job (billing/jobs.ts) keeps its own copy of these rules,
 * written first; it can move onto this once its pull request has landed.
 */
import {
  authUserExists,
  claimDeletionFollowups,
  deferDeletionFollowup,
  finishDeletionFollowup,
  giveUpDeletionFollowup,
} from '../system.ts';
import type { ClaimedFollowup, DeletionFollowupKind } from '../system.ts';
import { errorCode } from './runner.ts';
import type { JobContext, JobResult } from './runner.ts';

const HOUR_MS = 3_600_000;

/** A follow-up not done within this of being queued is given up (kept, counted). */
export const FOLLOWUP_GIVE_UP_AFTER_MS = 7 * 24 * HOUR_MS;

/** The wait before try `attempts + 1`: 1, 2, 4, 8, 16 hours, then a day; never shorter than asked. */
export function backoffMs(attempts: number, askedMs: number | null): number {
  const backoff = Math.min(2 ** Math.max(0, attempts - 1), 24) * HOUR_MS;
  return Math.max(backoff, askedMs ?? 0);
}

/** One kind of follow-up, as a job works through it. */
export interface FollowupWork {
  kind: DeletionFollowupKind;
  /** Rows claimed per run. */
  perRun: number;
  /** The account whose deletion the subject follows, or null when the subject is not one this kind reads. */
  ownerOf: (subject: string) => string | null;
  /** Removes it at the vendor ("not there" is done too). Throws on failure. */
  act: (subject: string, signal: AbortSignal) => Promise<void>;
  /** The job's own budget ran out mid-call: not a failure. */
  isStop: (error: unknown) => boolean;
  /** How long the vendor asked to wait, from its error. */
  askedWaitMs: (error: unknown) => number | null;
  /** A rate limit: this run stops after deferring the row. */
  isRateLimited: (error: unknown) => boolean;
}

type Outcome = 'done' | 'skipped' | 'failed' | 'given_up' | 'rate_limited' | 'stopped';

async function notYet(
  ctx: JobContext,
  work: FollowupWork,
  row: ClaimedFollowup,
  failure: { error: unknown } | null,
): Promise<'skipped' | 'failed' | 'given_up'> {
  const followup = { kind: work.kind, subject: row.subject, createdAt: row.createdAt };
  const code = failure === null ? 'user_present' : errorCode(failure.error);
  if (ctx.now.getTime() - row.createdAt.getTime() >= FOLLOWUP_GIVE_UP_AFTER_MS) {
    await giveUpDeletionFollowup(ctx.sql, followup, ctx.now, code);
    return 'given_up';
  }
  if (failure === null) {
    await deferDeletionFollowup(ctx.sql, followup, new Date(ctx.now.getTime() + HOUR_MS), null);
    return 'skipped';
  }
  const wait = backoffMs(row.attempts + 1, work.askedWaitMs(failure.error));
  await deferDeletionFollowup(ctx.sql, followup, new Date(ctx.now.getTime() + wait), code);
  return 'failed';
}

async function one(ctx: JobContext, work: FollowupWork, row: ClaimedFollowup): Promise<Outcome> {
  const owner = work.ownerOf(row.subject);
  if (owner === null) {
    await giveUpDeletionFollowup(
      ctx.sql,
      { kind: work.kind, subject: row.subject, createdAt: row.createdAt },
      ctx.now,
      'unreadable_subject',
    );
    return 'given_up';
  }
  // Only once the account is confirmed gone: a deletion that stopped half way leaves a live person.
  if (await authUserExists(ctx.sql, owner)) return notYet(ctx, work, row, null);
  try {
    await work.act(row.subject, ctx.signal);
  } catch (error) {
    if (work.isStop(error)) return 'stopped';
    const outcome = await notYet(ctx, work, row, { error });
    return work.isRateLimited(error) && outcome === 'failed' ? 'rate_limited' : outcome;
  }
  await finishDeletionFollowup(ctx.sql, work.kind, row.subject);
  return 'done';
}

/** Claims due rows of the kind and works through them inside the job's budget. Counts only. */
export async function runFollowups(ctx: JobContext, work: FollowupWork): Promise<JobResult> {
  const rows = await claimDeletionFollowups(ctx.sql, work.kind, ctx.now, work.perRun);
  const counts = { claimed: rows.length, done: 0, skipped: 0, failed: 0, given_up: 0 };
  // A claimed row left untouched (out of time, stopped, rate limited) is due again when its lease ends.
  for (const row of rows) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one vendor call at a time, inside the budget
    const outcome = await one(ctx, work, row);
    if (outcome === 'stopped') break;
    if (outcome === 'rate_limited') {
      counts.failed += 1;
      break;
    }
    counts[outcome] += 1;
  }
  return { counts };
}
