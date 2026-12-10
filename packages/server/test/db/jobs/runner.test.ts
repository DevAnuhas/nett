/**
 * The hourly jobs' runner (D-180): each job in its own try, one run record per job, one job's
 * failure never stopping the next, a job already running elsewhere left alone, and a time budget
 * the jobs can see. Job names carry a random suffix, so no other test's run interferes.
 */
import { describe, expect, it } from 'vitest';
import { runJobs } from '../../../src/jobs/runner.ts';
import type { Job, JobContext } from '../../../src/jobs/runner.ts';
import { beginJobRun } from '../../../src/system.ts';
import { supabaseAdminSql, testSql } from '../helpers.ts';

interface RunRow {
  outcome: string | null;
  counts: Record<string, number>;
  error: string | null;
  finished: boolean;
}

function name(label: string): string {
  return `test.${label}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

/** The job's run records, oldest first, read as the table's owner. */
async function runsOf(jobName: string): Promise<RunRow[]> {
  const admin = supabaseAdminSql();
  try {
    return [
      ...(await admin<RunRow[]>`
        select outcome, counts, error, finished_at is not null as finished
        from nett.job_runs where job = ${jobName} order by started_at`),
    ];
  } finally {
    await admin.end({ timeout: 5 });
  }
}

function job(jobName: string, run: Job['run']): Job {
  return { name: jobName, run };
}

describe('the hourly jobs runner', () => {
  it('runs each job and records its outcome and counts', async () => {
    const [a, b] = [name('first'), name('second')];
    const outcomes = await runJobs(testSql(), [
      job(a, async () => ({ counts: { done: 2 } })),
      job(b, async () => ({ counts: {}, outcome: 'skipped', error: 'not_configured' })),
    ]);
    expect(outcomes).toStrictEqual({ [a]: 'ok', [b]: 'skipped' });
    await expect(Promise.all([runsOf(a), runsOf(b)])).resolves.toStrictEqual([
      [{ outcome: 'ok', counts: { done: 2 }, error: null, finished: true }],
      [{ outcome: 'skipped', counts: {}, error: 'not_configured', finished: true }],
    ]);
  });

  it('records a failure with its code and goes on to the next job', async () => {
    const [broken, after] = [name('broken'), name('after')];
    const logged: string[] = [];
    const failure = Object.assign(new Error('vendor said no, with a message nobody keeps'), {
      code: 'http_503',
    });
    const outcomes = await runJobs(
      testSql(),
      [
        job(broken, async () => {
          throw failure;
        }),
        job(after, async () => ({ counts: { done: 1 } })),
      ],
      {
        onError: (jobName) => {
          logged.push(jobName);
        },
      },
    );
    expect(outcomes).toStrictEqual({ [broken]: 'error', [after]: 'ok' });
    await expect(runsOf(broken)).resolves.toStrictEqual([
      { outcome: 'error', counts: {}, error: 'http_503', finished: true },
    ]);
    expect(logged).toStrictEqual([broken]);
  });

  it('keeps only a safe code from an error (never its message)', async () => {
    const odd = name('odd');
    await runJobs(testSql(), [
      job(odd, async () => {
        throw new TypeError('a message with spaces and an id 0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51');
      }),
    ]);
    await expect(runsOf(odd)).resolves.toStrictEqual([
      { outcome: 'error', counts: {}, error: 'TypeError', finished: true },
    ]);
  });

  it('leaves a job alone while another run of it is going, and records nothing for it', async () => {
    const busy = name('busy');
    await beginJobRun(testSql(), busy, new Date());
    const ran = { n: 0 };
    const outcomes = await runJobs(testSql(), [
      job(busy, async () => {
        ran.n += 1;
        return { counts: {} };
      }),
    ]);
    expect(outcomes).toStrictEqual({ [busy]: 'busy' });
    expect(ran.n).toBe(0);
    await expect(runsOf(busy)).resolves.toHaveLength(1);
  });

  it('gives each job its time budget less its wrap-up, measured on the runner’s clock', async () => {
    const budgeted = name('budget');
    const clock = { ms: 1000 };
    const seen: boolean[] = [];
    await runJobs(
      testSql(),
      [
        job(budgeted, async (ctx: JobContext) => {
          seen.push(ctx.hasTime());
          // A 30 s limit: work may start until 3 s before it (JOB_WRAP_UP_MS), then the job wraps up.
          clock.ms += 26_999;
          seen.push(ctx.hasTime());
          clock.ms += 1;
          seen.push(ctx.hasTime());
          return { counts: {} };
        }),
      ],
      { clock: () => clock.ms, budgetMs: 30_000 },
    );
    expect(seen).toStrictEqual([true, true, false]);
  });

  it('hands every job the run’s clock and the pool', async () => {
    const timed = name('clock');
    const now = new Date();
    const seen: { now?: Date; same?: boolean } = {};
    await runJobs(
      testSql(),
      [
        job(timed, async (ctx) => {
          seen.now = ctx.now;
          seen.same = ctx.sql === testSql();
          return { counts: {} };
        }),
      ],
      { now: () => now },
    );
    expect(seen).toStrictEqual({ now, same: true });
  });

  it('refuses counts that are not whole numbers by recording the run as an error', async () => {
    const bad = name('bad_counts');
    const outcomes = await runJobs(testSql(), [job(bad, async () => ({ counts: { done: Number.NaN } }))]);
    expect(outcomes).toStrictEqual({ [bad]: 'error' });
  });
});
