/**
 * The hourly jobs' runner (D-180): the work that needs a vendor's key, run by the `jobs` Edge
 * Function, which pg_cron calls hourly through pg_net (nett.call_function). It is only a runner:
 * each job's logic lives with its area (billing and news; sign-in registers its own with its slice).
 *
 * Every job runs in its own try with its own record in nett.job_runs (outcome, counts, an error
 * code, never a message), for the admin panel's Jobs page. One job's failure never stops the next.
 * A job whose previous run is still going (started in the last 15 minutes, unfinished) is left
 * alone. The run has one deadline (RUN_BUDGET_MS, inside the 120 s pg_net waits for the answer), and
 * each job's limit is at most JOB_BUDGET_MS of what is left. A job checks `hasTime()` before each
 * piece of work and passes `signal` to vendor calls; both end JOB_WRAP_UP_MS before its limit, so it
 * can record what it did and return, leaving the rest for the next hour. A job still running at its
 * limit (one that ignores both) is given up on, recorded as `timed_out`, and the run moves on. The
 * deletion follow-up jobs run first; a job the deadline reaches is recorded as skipped.
 */
import type { Sql } from '../db.ts';
import { withinTime } from '../deadline.ts';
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
  /** Whether the job's budget allows starting another piece of work (until JOB_WRAP_UP_MS before its limit). */
  hasTime: () => boolean;
  /** Aborts JOB_WRAP_UP_MS before the job's limit: pass it to vendor calls. */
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
  /**
   * A deletion follow-up job (what a deleted account left at a vendor): runs before the others, so a
   * run short of time never starves the clean-up a deletion promised.
   */
  followups?: boolean;
}

export type JobOutcome = 'ok' | 'error' | 'skipped' | 'busy';

export interface RunJobsOptions {
  /** The run's clock (tests inject it). */
  now?: () => Date;
  /** Milliseconds, for the budget (tests inject it). Default Date.now. */
  clock?: () => number;
  /** Each job's limit, at most. Default JOB_BUDGET_MS. */
  budgetMs?: number;
  /** The whole run's budget. Default RUN_BUDGET_MS. */
  runBudgetMs?: number;
  /** A job that failed (the function's log): its name and the error. */
  onError?: (job: string, error: unknown) => void;
}

/** Each job's limit, at most; a job that needs longer finishes next hour. */
export const JOB_BUDGET_MS = 30_000;

/**
 * The whole run's budget. pg_cron's call (nett.call_function) waits 120 s for the answer, and the
 * jobs at 30 s each would take more, so the run has one deadline that leaves 10 s for the last
 * records and the answer: each job's limit is at most what is left of it, and a job it reaches is
 * recorded as skipped (`run_deadline`), not failed: due again next hour.
 */
export const RUN_BUDGET_MS = 110_000;

/** `hasTime()` and `signal` end this long before a job's limit: its time to record what it did. */
export const JOB_WRAP_UP_MS = 3000;

/** A job starts only with at least this much of the run left: some work, then its wrap-up. */
export const MIN_JOB_MS = JOB_WRAP_UP_MS + 2000;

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

/**
 * A job recorded as failed by the runner itself: counts that are not whole numbers
 * (`invalid_counts`), or still running at its limit (`timed_out`: given up on, the run moves on).
 */
class JobRunError extends Error {
  override name = 'JobRunError';
  readonly code: 'invalid_counts' | 'timed_out';

  constructor(code: 'invalid_counts' | 'timed_out') {
    super(code);
    this.code = code;
  }
}

function checkedCounts(counts: Record<string, number>): Record<string, number> {
  const whole = Object.values(counts).every((n) => Number.isSafeInteger(n) && n >= 0);
  if (!whole) throw new JobRunError('invalid_counts');
  return counts;
}

async function runOne(sql: Sql, job: Job, opts: RunJobsOptions): Promise<JobOutcome> {
  const now = opts.now?.() ?? new Date();
  const runId = await beginJobRun(sql, job.name, now);
  if (runId === null) return 'busy';
  const clock = opts.clock ?? Date.now;
  const limitMs = opts.budgetMs ?? JOB_BUDGET_MS;
  const workMs = Math.max(0, limitMs - JOB_WRAP_UP_MS);
  const started = clock();
  // The run's clock moved on by the time spent: for stamping reads and the run's end.
  const runTime = (): Date => new Date(now.getTime() + Math.max(0, clock() - started));
  try {
    // A hard limit: a job that ignores hasTime() and its signal is given up on at its limit.
    const result = await withinTime(
      async () =>
        job.run({
          sql,
          now,
          currentTime: runTime,
          hasTime: () => clock() - started < workMs,
          signal: AbortSignal.timeout(workMs),
        }),
      limitMs,
      () => new JobRunError('timed_out'),
    );
    // Returned, but after its limit by the run's clock: recorded as timed out all the same.
    if (clock() - started > limitMs) throw new JobRunError('timed_out');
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

/** Records a job the run's deadline reached before it could start: skipped, never failed. */
async function skipOne(sql: Sql, job: Job, opts: RunJobsOptions): Promise<JobOutcome> {
  const now = opts.now?.() ?? new Date();
  const runId = await beginJobRun(sql, job.name, now);
  if (runId === null) return 'busy';
  await finishJobRun(sql, runId, { finishedAt: now, outcome: 'skipped', counts: {}, error: 'run_deadline' });
  return 'skipped';
}

/** The deletion follow-up jobs first, then the rest, each group in the order given. */
export function runOrder(jobs: readonly Job[]): Job[] {
  return [...jobs.filter((j) => j.followups === true), ...jobs.filter((j) => j.followups !== true)];
}

/**
 * Runs the jobs one after another, the deletion follow-ups first, inside the run's one deadline:
 * each one's outcome, by name.
 */
export async function runJobs(
  sql: Sql,
  jobs: readonly Job[],
  opts: RunJobsOptions = {},
): Promise<Record<string, JobOutcome>> {
  const outcomes: Record<string, JobOutcome> = {};
  const clock = opts.clock ?? Date.now;
  const runStart = clock();
  const runBudgetMs = opts.runBudgetMs ?? RUN_BUDGET_MS;
  const jobBudgetMs = opts.budgetMs ?? JOB_BUDGET_MS;
  for (const job of runOrder(jobs)) {
    const left = runBudgetMs - (clock() - runStart);
    try {
      // oxlint-disable-next-line no-await-in-loop -- one job at a time: each has its own budget
      outcomes[job.name] = await (left < MIN_JOB_MS
        ? skipOne(sql, job, opts)
        : runOne(sql, job, { ...opts, budgetMs: Math.min(jobBudgetMs, left) }));
    } catch (error) {
      // The run could not even be recorded (the database is down): the next job still gets its turn.
      opts.onError?.(job.name, error);
      outcomes[job.name] = 'error';
    }
  }
  return outcomes;
}
