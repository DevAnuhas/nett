/**
 * News's hourly jobs (docs/email.md, D-180), registered with the `jobs` function's runner:
 *
 * - news.sync_contacts: every subscriber whose state Resend has not heard yet gets its contact
 *   created, updated, replaced (an account's address changed) or unsubscribed (sync.ts).
 * - news.welcome: the welcome email after the first subscribe (onboarding, Settings or the footer),
 *   inside the day's cap; over it, the rest wait for the next UTC day. A refused send is given back
 *   to the day. A welcome not sent within 7 days of first being due is given up, whatever kept it
 *   (failures or the cap): it is no longer a welcome.
 * - news.resend_deletions: the Resend contacts deleted accounts left (`resend_contact` follow-ups,
 *   `<owner id>:<contact id>` for each contact Nett stored, `<owner id>:<address>` for the account's
 *   address and the old ones not cleaned yet), deleted only once the account is confirmed gone (jobs/followups.ts), and never
 *   while a subscriber holds the contact or the address again (contacts.ts): that one is left alone
 *   and counted `already_gone`, as nothing of the deleted account's is left to delete.
 * - news.prune: expired footer signups, old webhook ids and counters.
 *
 * Counts only, never an address or an id. The Resend jobs are `skipped` where the function has no
 * key. The job's own budget running out mid-call is not a failure: what was left waits an hour.
 */
import type { Job, JobContext, JobResult } from '../jobs/runner.ts';
import { FOLLOWUP_GIVE_UP_AFTER_MS, followupRetryWaitMs, runFollowups } from '../jobs/followups.ts';
import {
  claimNewsContacts,
  markNewsPropertyChanges,
  newsAddressHeld,
  claimNewsWelcomes,
  deferNewsWelcome,
  finishNewsWelcome,
  newsWelcomeStillDue,
  pruneNews,
  releaseNewsSend,
  reserveNewsSend,
} from './system.ts';
import type { NewsContactRow, NewsWelcomeRow } from './system.ts';
import type { NewsDeps } from './deps.ts';
import { welcomeEmail } from './emails.ts';
import { isUuid } from '../platform/validate.ts';
import { ResendError, isResendContactId, isResendRateLimited, isResendStop, resendWaitMs } from './resend.ts';
import { removeContact } from './contacts.ts';
import { syncSubscriber } from './sync.ts';
import { unsubscribeToken } from './tokens.ts';

/** Subscribers synced per run (Resend allows a few requests a second). */
export const SYNCS_PER_RUN = 100;
/** Accounts whose properties are compared with Resend's copy per run. */
export const PROPERTY_CHECKS_PER_RUN = 500;
/** Welcome emails per run. */
export const WELCOMES_PER_RUN = 40;
/** Contacts deleted per run. */
export const CONTACT_DELETIONS_PER_RUN = 50;

const NOT_CONFIGURED: JobResult = { outcome: 'skipped', counts: {}, error: 'not_configured' };

/** What the jobs need: the request-side deps without the pool (the runner gives its own). */
export type NewsJobDeps = Omit<NewsDeps, 'sql' | 'now'>;

/** What a `resend_contact` follow-up deletes: a contact by id, or the contact for an address. */
export type ContactTarget = { contactId: string } | { email: string };

const ADDRESS = /^[^@:\s]+@[^@:\s]+$/u;

/** A `resend_contact` subject: the account and what to delete, or null when it is not one. */
export function readContactSubject(subject: string): { ownerId: string; target: ContactTarget } | null {
  const at = subject.indexOf(':');
  const ownerId = subject.slice(0, at);
  const rest = subject.slice(at + 1);
  if (at === -1 || !isUuid(ownerId)) return null;
  // An address has an `@`, which no contact id has.
  if (ADDRESS.test(rest) && rest === rest.toLowerCase() && rest.length <= 254) {
    return { ownerId: ownerId.toLowerCase(), target: { email: rest } };
  }
  return isResendContactId(rest) ? { ownerId: ownerId.toLowerCase(), target: { contactId: rest } } : null;
}

/** The start of the next UTC day: when the day's cap opens again. */
export function nextUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

type SyncCounts = Record<'claimed' | 'synced' | 'stale' | 'gone' | 'failed', number>;

/**
 * Syncs the claimed rows one at a time inside the budget, counting each outcome; the ids found
 * stale, and whether the budget stopped it.
 */
async function syncRows(
  ctx: JobContext,
  deps: NewsJobDeps,
  rows: readonly NewsContactRow[],
  counts: SyncCounts,
): Promise<{ stale: string[]; stopped: boolean }> {
  const stale: string[] = [];
  for (const row of rows) {
    if (!ctx.hasTime()) return { stale, stopped: true };
    // oxlint-disable-next-line no-await-in-loop -- one contact at a time, inside the budget
    const outcome = await syncSubscriber({ ...deps, sql: ctx.sql }, row, {
      now: ctx.now,
      signal: ctx.signal,
      currentTime: ctx.currentTime ?? (() => ctx.now),
    });
    if (outcome === 'stopped') return { stale, stopped: true };
    counts[outcome] += 1;
    if (outcome === 'stale') stale.push(row.id);
  }
  return { stale, stopped: false };
}

async function syncContacts(ctx: JobContext, deps: NewsJobDeps): Promise<JobResult> {
  // Properties (bank codes, setup steps) change without a consent change: a bounded check per run
  // makes the changed ones due, so Resend's copy never goes stale.
  const properties = await markNewsPropertyChanges(ctx.sql, ctx.now, PROPERTY_CHECKS_PER_RUN);
  const rows = await claimNewsContacts(ctx.sql, ctx.now, SYNCS_PER_RUN, null);
  const counts = { claimed: rows.length, synced: 0, stale: 0, gone: 0, failed: 0 };
  const first = await syncRows(ctx, deps, rows, counts);
  // A row found stale is due at once, what Resend holds unknown: it is claimed and pushed once more
  // in this run rather than an hour later (once: a second overlap waits for the next run).
  const reclaimed = first.stopped
    ? []
    : await Promise.all(first.stale.map(async (id) => claimNewsContacts(ctx.sql, ctx.now, 1, id)));
  const again = reclaimed.flat();
  counts.claimed += again.length;
  await syncRows(ctx, deps, again, counts);
  return { counts: { properties, ...counts } };
}

type WelcomeOutcome = 'sent' | 'cancelled' | 'failed' | 'given_up' | 'over_cap' | 'rate_limited' | 'stopped';

/** Not sent within 7 days of first being due, whatever kept it: no longer a welcome. */
function tooLateToWelcome(row: NewsWelcomeRow, now: Date): boolean {
  return now.getTime() - row.dueSince.getTime() >= FOLLOWUP_GIVE_UP_AFTER_MS;
}

/**
 * Sends one claimed welcome inside the day's cap. Read again just before the send: a withdrawal (or
 * a send by another run) since the claim gets nothing, and the reserved send is given back.
 * Exported for the job and its tests.
 */
export async function sendClaimedWelcome(
  ctx: JobContext,
  deps: NewsJobDeps,
  row: NewsWelcomeRow,
): Promise<WelcomeOutcome> {
  if (row.email === null || tooLateToWelcome(row, ctx.now)) {
    await finishNewsWelcome(ctx.sql, row.id, false, ctx.now);
    return 'given_up';
  }
  if (!(await reserveNewsSend(ctx.sql, 'welcomes', ctx.now, deps.dailyCap))) return 'over_cap';
  if (!(await newsWelcomeStillDue(ctx.sql, row.id))) {
    await releaseNewsSend(ctx.sql, 'welcomes', ctx.now);
    return 'cancelled';
  }
  const message = welcomeEmail({
    kind: row.footer ? 'footer' : 'account',
    to: row.email,
    subscriberId: row.id,
    unsubscribeToken: await unsubscribeToken(deps.tokenSecret, row.id),
    links: deps.links,
  });
  try {
    await deps.resend.sendEmail(message, { signal: ctx.signal });
  } catch (error) {
    // Stopped mid-call: it may have gone; the idempotency key makes the next try safe.
    if (isResendStop(error)) return 'stopped';
    deps.onError?.('news welcome', error);
    if (error instanceof ResendError && error.definite) await releaseNewsSend(ctx.sql, 'welcomes', ctx.now);
    // Due again after the backoff; a retry that lands past 7 days is given up when it is claimed.
    const wait = followupRetryWaitMs(row.attempts + 1, resendWaitMs(error) ?? 0);
    await deferNewsWelcome(ctx.sql, row.id, new Date(ctx.now.getTime() + wait), true);
    return isResendRateLimited(error) ? 'rate_limited' : 'failed';
  }
  await finishNewsWelcome(ctx.sql, row.id, true, ctx.now);
  return 'sent';
}

async function welcomes(ctx: JobContext, deps: NewsJobDeps): Promise<JobResult> {
  const rows = await claimNewsWelcomes(ctx.sql, ctx.now, WELCOMES_PER_RUN);
  const counts = { claimed: rows.length, sent: 0, cancelled: 0, failed: 0, given_up: 0, waiting: 0 };
  for (const [index, row] of rows.entries()) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one email at a time, inside the budget and the cap
    const outcome = await sendClaimedWelcome(ctx, deps, row);
    if (outcome === 'stopped') break;
    if (outcome === 'over_cap') {
      // The day's cap is reached: this one and the rest wait for tomorrow (not a failure), unless
      // 7 days have passed since they were first due.
      const rest = rows.slice(index);
      const late = rest.filter((w) => tooLateToWelcome(w, ctx.now));
      const waiting = rest.filter((w) => !tooLateToWelcome(w, ctx.now));
      // oxlint-disable-next-line no-await-in-loop -- once, then the loop ends
      await Promise.all([
        ...late.map(async (w) => finishNewsWelcome(ctx.sql, w.id, false, ctx.now)),
        ...waiting.map(async (w) => deferNewsWelcome(ctx.sql, w.id, nextUtcDay(ctx.now), false)),
      ]);
      counts.given_up += late.length;
      counts.waiting += waiting.length;
      break;
    }
    if (outcome === 'rate_limited') {
      counts.failed += 1;
      break;
    }
    counts[outcome] += 1;
  }
  return { counts };
}

/** The contact a deleted account's address still has at Resend, unless a live subscriber has the address. */
async function contactAt(
  ctx: JobContext,
  deps: NewsJobDeps,
  email: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (await newsAddressHeld(ctx.sql, email)) return null;
  const found = await deps.resend.getContactByEmail(email, { signal });
  return found === 'absent' ? null : found.id;
}

async function contactDeletions(ctx: JobContext, deps: NewsJobDeps): Promise<JobResult> {
  return runFollowups(ctx, {
    kind: 'resend_contact',
    perRun: CONTACT_DELETIONS_PER_RUN,
    read: (subject) => {
      const parsed = readContactSubject(subject);
      return parsed === null ? null : { ownerId: parsed.ownerId, item: parsed.target };
    },
    act: async (target, signal) => {
      const contactId =
        'email' in target ? await contactAt(ctx, deps, target.email, signal) : target.contactId;
      if (contactId === null) return 'already_gone';
      const removed = await removeContact({ sql: ctx.sql, resend: deps.resend }, contactId, {
        now: ctx.now,
        signal,
        except: null,
      });
      return removed === 'deleted' ? 'done' : 'already_gone';
    },
    isStop: isResendStop,
    askedWaitMs: resendWaitMs,
    isRateLimited: isResendRateLimited,
  });
}

async function prune(ctx: JobContext): Promise<JobResult> {
  return { counts: { pending: await pruneNews(ctx.sql, ctx.now) } };
}

/** News's jobs for the runner. Without Resend's key the three Resend jobs are skipped. */
export function newsJobs(deps: NewsJobDeps | null): Job[] {
  return [
    {
      name: 'news.sync_contacts',
      run: async (ctx) => (deps === null ? NOT_CONFIGURED : syncContacts(ctx, deps)),
    },
    {
      name: 'news.welcome',
      run: async (ctx) => (deps === null ? NOT_CONFIGURED : welcomes(ctx, deps)),
    },
    {
      name: 'news.resend_deletions',
      run: async (ctx) => (deps === null ? NOT_CONFIGURED : contactDeletions(ctx, deps)),
      followups: true,
    },
    { name: 'news.prune', run: prune },
  ];
}
