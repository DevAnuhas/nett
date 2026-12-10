/**
 * The hourly jobs' runner (D-180): the work that needs a vendor's key, run by the `jobs` Edge
 * Function, which pg_cron calls hourly through pg_net (nett.call_function). It is only a runner:
 * each job's logic lives with its area (billing and sign-in today; news registers its own later).
 *
 * Every job runs in its own try with its own record in nett.job_runs (outcome, counts, an error
 * code, never a message), for the admin panel's Jobs page. One job's failure never stops the next.
 * A job whose previous run is still going (started in the last 15 minutes, unfinished) is left
 * alone. Each job gets a time budget, so the whole run ends inside the function's wall-clock limit:
 * a job checks `hasTime()` before each piece of work and leaves the rest for the next hour.
 */
import type { Sql } from '../db.ts';
import { beginJobRun, finishJobRun } from '../system.ts';

export interface JobContext {
  sql: Sql;
  /** The run's clock: when it started. */
  now: Date;
  /**
   * The time now, as the run's clock has moved on since it started: stamp vendor reads with it, so
   * a write never claims to be older than it is (D-164). Absent: use the real clock.
   */
  currentTime?: () => Date;
  /** Whether the job's budget allows starting another piece of work. */
  hasTime: () => boolean;
  /** Aborts at the end of the job's budget: pass it to vendor calls. */
  signal: AbortSignal;
}

export interface JobResult {
  /** What the run did, as whole numbers (no ids, no words). */
  counts: Record<string, number>;
  /** `skipped`: the job could not run here (not configured). Default `ok`. */
  outcome?: 'ok' | 'skipped';
  /** Why it was skipped: a code. */
  error?: string;
}

export interface Job {
  /** `<area>.<job>`, e.g. `billing.missed_renewals`. */
  name: string;
  run: (ctx: JobContext) => Promise<JobResult>;
}

export type JobOutcome = 'ok' | 'error' | 'skipped' | 'busy';

export interface RunJobsOptions {
  /** The run's clock (tests inject it). */
  now?: () => Date;
  /** Milliseconds, for the budget (tests inject it). Default Date.now. */
  clock?: () => number;
  /** Each job's budget. Default JOB_BUDGET_MS. */
  budgetMs?: number;
  /** A job that failed (the function's log): its name and the error. */
  onError?: (job: string, error: unknown) => void;
}

/**
 * Each job's share of a run. A hosted Edge Function may run for 150 s; four jobs today (billing's
 * three and sign-in's one) take at most 120 s, and a job that needs longer finishes next hour.
 */
export const JOB_BUDGET_MS = 30_000;

const CODE = /^[A-Za-z0-9_.:-]{1,64}$/u;

/** A code for the record: the error's `code`, else its name; never its message. */
export function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code: unknown = Reflect.get(error, 'code');
    if (typeof code === 'string' && CODE.test(code)) return code;
    const name: unknown = Reflect.get(error, 'name');
    if (typeof name === 'string' && CODE.test(name)) return name;
  }
  return 'error';
}

class InvalidCountsError extends Error {
  override name = 'InvalidCountsError';
  readonly code = 'invalid_counts';
}

function checkedCounts(counts: Record<string, number>): Record<string, number> {
  if (!Object.values(counts).every((n) => Number.isSafeInteger(n) && n >= 0)) throw new InvalidCountsError();
  return counts;
}

async function runOne(sql: Sql, job: Job, opts: RunJobsOptions): Promise<JobOutcome> {
  const now = opts.now?.() ?? new Date();
  const runId = await beginJobRun(sql, job.name, now);
  if (runId === null) return 'busy';
  const clock = opts.clock ?? Date.now;
  const budgetMs = opts.budgetMs ?? JOB_BUDGET_MS;
  const started = clock();
  // The run's clock moved on by the time spent: for stamping reads and the run's end.
  const runTime = (): Date => new Date(now.getTime() + Math.max(0, clock() - started));
  try {
    const result = await job.run({
      sql,
      now,
      currentTime: runTime,
      hasTime: () => clock() - started < budgetMs,
      signal: AbortSignal.timeout(budgetMs),
    });
    const outcome = result.outcome ?? 'ok';
    await finishJobRun(sql, runId, {
      finishedAt: runTime(),
      outcome,
      counts: checkedCounts(result.counts),
      error: result.error === undefined ? null : errorCode({ code: result.error }),
    });
    return outcome;
  } catch (error) {
    opts.onError?.(job.name, error);
    await finishJobRun(sql, runId, {
      finishedAt: runTime(),
      outcome: 'error',
      counts: {},
      error: errorCode(error),
    }).catch(() => null);
    return 'error';
  }
}

/** Runs the jobs one after another: each one's outcome, by name. */
export async function runJobs(
  sql: Sql,
  jobs: readonly Job[],
  opts: RunJobsOptions = {},
): Promise<Record<string, JobOutcome>> {
  const outcomes: Record<string, JobOutcome> = {};
  for (const job of jobs) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one job at a time: each has its own budget
      outcomes[job.name] = await runOne(sql, job, opts);
    } catch (error) {
      // The run could not even be recorded (the database is down): the next job still gets its turn.
      opts.onError?.(job.name, error);
      outcomes[job.name] = 'error';
    }
  }
  return outcomes;
}
