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
 *   once (`unreadable_subject`), and so is a failure the kind knows is permanent (its own code):
 *   nothing could ever act on them.
 * - The job's own budget running out mid-call is not a failure: the row stays leased and is due
 *   again when the lease ends.
 * - Deferring and giving up touch only the row as claimed (its created_at): one queued again
 *   meanwhile (the person deleted again) starts its own 7 days.
 *
 * One module for every kind: `runFollowups` works through a kind with these rules (billing's
 * `revenuecat_customer`, news's `resend_contact`; sign-in's `apple_token` plugs in the same way):
 * the kind says how to read a subject, how to act on its item, and which of its errors stop the job,
 * ask for a wait, rate-limit or can never succeed. `followupRetryWaitMs` is the same wait for other
 * vendor retries.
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

/**
 * How a follow-up ended at the vendor: removed (`done`), or nothing of the deleted account's was left
 * to remove (`already_gone`: the vendor confirmed it had none, RevenueCat's `resource_missing` or
 * Resend's `not_found`; or the kind left it alone because a live subscriber holds it now, as news's
 * `resend_contact` does), counted apart.
 */
export type FollowupDone = 'done' | 'already_gone';

/** One kind of follow-up, as `runFollowups` works through it. `Item` is what a subject holds. */
export interface FollowupWork<Item> {
  kind: DeletionFollowupKind;
  /** Rows claimed per run. */
  perRun: number;
  /**
   * What a subject holds: the account whose deletion it follows, and the kind's own item (a
   * customer id, a contact id, a sealed token). Null when it is not a subject this kind reads: the
   * row is given up at once as `unreadable_subject`.
   */
  read: (subject: string) => { ownerId: string; item: Item } | null;
  /** Removes the item at the vendor. Throws on failure: the error's code is recorded, never its message. */
  act: (item: Item, signal: AbortSignal) => Promise<FollowupDone>;
  /** The job's own budget ran out mid-call: not a failure. */
  isStop: (error: unknown) => boolean;
  /** How long the vendor asked to wait, from its error (null: it did not say). */
  askedWaitMs: (error: unknown) => number | null;
  /** A rate limit: this run stops after deferring the row. */
  isRateLimited: (error: unknown) => boolean;
  /**
   * A failure that can never succeed (a revoked key the vendor refuses for good, say): the code to
   * give the row up at once with, kept for an operator and never retried; null for any other.
   */
  isPermanent?: (error: unknown) => string | null;
}

type Outcome = FollowupDone | 'skipped' | 'failed' | 'given_up' | 'rate_limited' | 'stopped';

async function giveUpNow(
  ctx: JobContext,
  kind: DeletionFollowupKind,
  row: ClaimedFollowup,
  code: string,
): Promise<'given_up'> {
  await giveUpDeletionFollowup(
    ctx.sql,
    { kind, subject: row.subject, createdAt: row.createdAt },
    ctx.now,
    code,
  );
  return 'given_up';
}

async function one<Item>(ctx: JobContext, work: FollowupWork<Item>, row: ClaimedFollowup): Promise<Outcome> {
  const read = work.read(row.subject);
  if (read === null) return giveUpNow(ctx, work.kind, row, 'unreadable_subject');
  // Only once the account is confirmed gone: a deletion that stopped half way leaves a live person.
  if (await authUserExists(ctx.sql, read.ownerId)) return followupNotYet(ctx, work.kind, row, null);
  try {
    const done = await work.act(read.item, ctx.signal);
    await finishDeletionFollowup(ctx.sql, work.kind, row.subject);
    return done;
  } catch (error) {
    if (work.isStop(error)) return 'stopped';
    const permanent = work.isPermanent?.(error) ?? null;
    if (permanent !== null) return giveUpNow(ctx, work.kind, row, permanent);
    const failure = { code: errorCode(error), askedMs: work.askedWaitMs(error) ?? 0 };
    const outcome = await followupNotYet(ctx, work.kind, row, failure);
    return work.isRateLimited(error) && outcome === 'failed' ? 'rate_limited' : outcome;
  }
}

/** Claims due rows of the kind and works through them inside the job's budget. Counts only. */
export async function runFollowups<Item>(ctx: JobContext, work: FollowupWork<Item>): Promise<JobResult> {
  const rows = await claimDeletionFollowups(ctx.sql, work.kind, ctx.now, work.perRun);
  const counts = { claimed: rows.length, done: 0, already_gone: 0, skipped: 0, failed: 0, given_up: 0 };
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
