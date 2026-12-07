/**
 * The hourly tick (ARCHITECTURE.md §8.5): for each owner, in their own time zone, decide which
 * jobs are due and run each in its own RLS-scoped transaction as a system actor. FD maturity
 * reminders and stale MMF prices are part of review.runReviewSweep (engine). Jobs are
 * idempotent (dedupe keys, "once per week" use-cases), and those keyed to a day run at or after
 * their hour so a missed tick catches up later that day. One failing owner or job never stops
 * the rest.
 */
import { audit, one, withUser } from '../db.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { enqueueNotification } from '../notify.ts';
import { AI_POLICY } from '../ai/config.ts';
import { raiseCashCheck, runReviewSweep } from '../review.ts';
import { finalizeAbandonedAiBudget, listOwnersForJobs, sweepAiProposals } from '../system.ts';
import { digestNotification } from './notifications.ts';

export type JobName = 'digest' | 'cash_check' | 'review_sweep' | 'demo_reset';
export const JOB_NAMES: readonly JobName[] = ['digest', 'cash_check', 'review_sweep', 'demo_reset'];

/** Local hours of the fixed daily jobs. */
export const JOB_HOURS = { demoReset: 3, reviewSweep: 5 } as const;

export interface OwnerSchedule {
  userId: string;
  timeZone: string;
  digestHour: number;
  cashCheckWeekday: number;
  isDemo: boolean;
}

export interface LocalTime {
  /** YYYY-MM-DD in the owner's zone. */
  date: string;
  hour: number;
  /** 0 = Sunday. */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function zoneFormat(timeZone: string): Intl.DateTimeFormat | null {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    });
  } catch {
    return null;
  }
}

/** Wall-clock date, hour and weekday of `now` in `timeZone` (an unknown zone falls back to Asia/Colombo). */
export function localTime(now: Date, timeZone: string): LocalTime {
  const format = zoneFormat(timeZone) ?? zoneFormat('Asia/Colombo');
  if (format === null) throw new RangeError('no time zone support');
  const parts = Object.fromEntries(format.formatToParts(now).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? 'Sun'),
  };
}

const DAY_MS = 86_400_000;

/** ISO 8601 week of a date ('2026-W53'), for "once a week" dedupe keys. */
export function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const mondayBased = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - mondayBased + 3); // the Thursday of this week decides its year
  const year = d.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const firstThursday = Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((d.getTime() - firstThursday) / (7 * DAY_MS));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Which jobs are due for this owner at `now`. Pure. */
export function jobsDue(owner: OwnerSchedule, now: Date): JobName[] {
  const local = localTime(now, owner.timeZone);
  const due: JobName[] = [];
  if (local.hour >= owner.digestHour) due.push('digest');
  if (local.weekday === owner.cashCheckWeekday && local.hour >= owner.digestHour) due.push('cash_check');
  if (local.hour === JOB_HOURS.reviewSweep) due.push('review_sweep');
  if (owner.isDemo && local.hour === JOB_HOURS.demoReset) due.push('demo_reset');
  return due;
}

export interface TickDeps {
  sql: Sql;
  /** Injectable for tests; default: the review use-cases. */
  review?: { raiseCashCheck: typeof raiseCashCheck; runReviewSweep: typeof runReviewSweep };
  /** Re-seeds a demo workspace (wired by the web app; absent = skipped). */
  resetDemo?: (owner: { userId: string; timeZone: string }, now: Date) => Promise<void>;
  /** Only these owners (a manual re-run; tests). Default: every owner. */
  ownerIds?: readonly string[];
}

export interface TickSummary {
  owners: number;
  ran: Record<JobName, number>;
  /** Jobs that changed something (and were audited). */
  acted: Record<JobName, number>;
  failed: number;
  /** The AI proposals' sweep (docs/ai.md §6): counts, or null when it failed. */
  ai: { expired: number; orphaned: number; cleared: number } | null;
}

function jobActor(userId: string, job: JobName): Actor {
  return { type: 'system', userId, id: `cron.${job}`, label: 'Scheduler' };
}

async function digestJob(ctx: Ctx, local: LocalTime): Promise<boolean> {
  const counts = one(
    await ctx.tx<{ open: number; urgent: number }[]>`
      select count(*)::integer as open, (count(*) filter (where urgent))::integer as urgent
      from nett.questions where status = 'open'`,
  );
  const notification = digestNotification({
    localDate: local.date,
    open: counts.open,
    urgent: counts.urgent,
  });
  if (notification === null) return false;
  const inserted = await ctx.tx`
    select 1 from nett.notifications where dedupe_key = ${notification.dedupeKey ?? ''}`;
  if (inserted.length > 0) return false;
  await enqueueNotification(ctx, notification);
  await ctx.tx`update nett.questions set digested_at = ${ctx.now} where status = 'open' and digested_at is null`;
  return true;
}

type DbJob = Exclude<JobName, 'demo_reset'>;

async function runDbJob(deps: TickDeps, owner: OwnerSchedule, job: DbJob, now: Date): Promise<boolean> {
  const review = deps.review ?? { raiseCashCheck, runReviewSweep };
  const local = localTime(now, owner.timeZone);
  return withUser(
    deps.sql,
    jobActor(owner.userId, job),
    async (ctx) => {
      if (job === 'digest') return digestJob(ctx, local);
      if (job === 'cash_check') return (await review.raiseCashCheck(ctx)) !== null;
      const sweep = await review.runReviewSweep(ctx);
      return sweep.flagged > 0;
    },
    { now },
  );
}

/** Runs one job; true when it changed something. */
async function runJob(deps: TickDeps, owner: OwnerSchedule, job: JobName, now: Date): Promise<boolean> {
  if (job !== 'demo_reset') return runDbJob(deps, owner, job, now);
  if (deps.resetDemo === undefined) return false;
  await deps.resetDemo({ userId: owner.userId, timeZone: owner.timeZone }, now);
  return true;
}

/** A short machine code for the audit log: NettError/Postgres `code`, else the error name. */
function errorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'error';
  const code: unknown = Reflect.get(error, 'code');
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.name : 'error';
}

function emptyCounts(): Record<JobName, number> {
  return { digest: 0, cash_check: 0, review_sweep: 0, demo_reset: 0 };
}

/**
 * The AI proposals' sweep, once per tick across every owner (or only `ownerIds`): expired Explain
 * proposals and open ones whose question closed are deleted, confirmed ones' words cleared after
 * AI_POLICY.wordsClearedAfterDays. Through system.ts: no owner is signed in. Null when it failed.
 */
async function aiSweep(deps: TickDeps, now: Date): Promise<TickSummary['ai']> {
  try {
    // A per-owner test tick does not settle other owners' live usage.
    if (deps.ownerIds === undefined) await finalizeAbandonedAiBudget(deps.sql, now);
    return await sweepAiProposals(deps.sql, {
      now,
      clearAfterDays: AI_POLICY.wordsClearedAfterDays,
      ownerIds: deps.ownerIds ?? null,
    });
  } catch {
    return null;
  }
}

/** Runs every due job for every owner. Returns counts only (no user data). */
export async function runTick(deps: TickDeps, now: Date = new Date()): Promise<TickSummary> {
  const all = await listOwnersForJobs(deps.sql);
  const only = deps.ownerIds === undefined ? null : new Set(deps.ownerIds);
  const owners = only === null ? all : all.filter((o) => only.has(o.userId));
  const summary: TickSummary = {
    owners: owners.length,
    ran: emptyCounts(),
    acted: emptyCounts(),
    failed: 0,
    ai: await aiSweep(deps, now),
  };
  if (summary.ai === null) summary.failed += 1;
  await Promise.all(
    owners.map(async (owner) => {
      for (const job of jobsDue(owner, now)) {
        summary.ran[job] += 1;
        try {
          // oxlint-disable-next-line no-await-in-loop -- an owner's jobs run in order
          const acted = await runJob(deps, owner, job, now);
          if (acted) {
            summary.acted[job] += 1;
            // oxlint-disable-next-line no-await-in-loop -- see above
            await audit(deps.sql, jobActor(owner.userId, job), { action: `cron.${job}`, outcome: 'ok' });
          }
        } catch (error) {
          summary.failed += 1;
          // oxlint-disable-next-line no-await-in-loop -- see above
          await audit(deps.sql, jobActor(owner.userId, job), {
            action: `cron.${job}`,
            outcome: 'error',
            detail: { error: errorCode(error) },
          }).catch(() => null);
        }
      }
    }),
  );
  return summary;
}
