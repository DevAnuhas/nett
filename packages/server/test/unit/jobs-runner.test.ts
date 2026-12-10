/**
 * The hourly run's order and deadline (jobs/runner.ts runJobs, D-180): the deletion follow-up jobs
 * first, each job given at most 30 s of what is left of the run's 140 s, and a job the deadline
 * reaches recorded as skipped, never failed. A fake clock and a stand-in for the run record.
 */
import { describe, expect, it } from 'vitest';
import type { Sql } from '../../src/db.ts';
import { JOB_BUDGET_MS, RUN_BUDGET_MS, runJobs, runOrder } from '../../src/jobs/runner.ts';
import type { Job, JobContext } from '../../src/jobs/runner.ts';

interface Finished {
  outcome: unknown;
  error: unknown;
}

/** The run record's two calls, answered in memory: each begun run's id, and how each one finished. */
function fakeRecord(): { sql: Sql; finished: Finished[] } {
  const finished: Finished[] = [];
  async function query(strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> {
    const text = strings.join('?');
    if (text.includes('begin_job_run')) return [{ id: crypto.randomUUID() }];
    if (text.includes('finish_job_run')) finished.push({ outcome: values[2], error: values[4] });
    return [];
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in for the two record calls
  const sql = Object.assign(query, { json: (value: unknown) => value }) as unknown as Sql;
  return { sql, finished };
}

/** A clock the jobs move on by hand. */
function fakeClock(): { now: () => number; spend: (ms: number) => void } {
  let at = 0;
  return {
    now: () => at,
    spend: (ms) => {
      at += ms;
    },
  };
}

async function noop(): Promise<{ counts: Record<string, number> }> {
  return { counts: {} };
}

/** A job that spends `ms` on the clock and notes that it ran. */
function job(
  name: string,
  ms: number,
  run: { spend: (ms: number) => void; seen: string[]; followups?: boolean },
): Job {
  return {
    name,
    followups: run.followups ?? false,
    run: async (ctx: JobContext) => {
      run.seen.push(name);
      run.spend(ms);
      return { counts: { hadTime: Number(ctx.hasTime()) } };
    },
  };
}

describe('runJobs', () => {
  it('runs the deletion follow-ups first, keeping each group’s order', () => {
    const jobs: Job[] = [
      { name: 'a.one', run: noop },
      { name: 'a.deletions', run: noop, followups: true },
      { name: 'b.one', run: noop },
      { name: 'b.deletions', run: noop, followups: true },
    ];
    expect(runOrder(jobs).map((j) => j.name)).toStrictEqual(['a.deletions', 'b.deletions', 'a.one', 'b.one']);
  });

  it('gives each job at most 30 s of what is left, and records the ones the deadline reached as skipped', async () => {
    const { sql, finished } = fakeRecord();
    const clock = fakeClock();
    const seen: string[] = [];
    const jobs = [
      job('billing.one', 50_000, { spend: clock.spend, seen }),
      job('news.deletions', 20_000, { spend: clock.spend, seen, followups: true }),
      job('billing.two', 50_000, { spend: clock.spend, seen }),
      job('news.three', 29_000, { spend: clock.spend, seen }),
      job('news.four', 10_000, { spend: clock.spend, seen }),
    ];
    const outcomes = await runJobs(sql, jobs, { clock: clock.now, now: () => new Date(0) });
    expect({ outcomes, seen, finished }).toStrictEqual({
      outcomes: {
        'news.deletions': 'ok',
        'billing.one': 'ok',
        'billing.two': 'ok',
        'news.three': 'ok',
        'news.four': 'skipped',
      },
      // 20 + 50 + 50 = 120 s spent: news.three gets 20 s (not 30) and runs out; news.four never starts.
      seen: ['news.deletions', 'billing.one', 'billing.two', 'news.three'],
      finished: [
        { outcome: 'ok', error: null },
        { outcome: 'ok', error: null },
        { outcome: 'ok', error: null },
        { outcome: 'ok', error: null },
        { outcome: 'skipped', error: 'run_deadline' },
      ],
    });
    expect([JOB_BUDGET_MS, RUN_BUDGET_MS]).toStrictEqual([30_000, 140_000]);
  });

  it('tells a job its time is up at 30 s, and earlier when the run has less left', async () => {
    const { sql } = fakeRecord();
    const clock = fakeClock();
    const seen: string[] = [];
    const hadTime: number[] = [];
    const probe = (name: string, ms: number): Job => ({
      name,
      run: async (ctx) => {
        seen.push(name);
        clock.spend(ms);
        hadTime.push(Number(ctx.hasTime()));
        return { counts: {} };
      },
    });
    await runJobs(sql, [probe('a.full', 29_999), probe('b.over', 30_000), probe('c.short', 10_000)], {
      clock: clock.now,
      now: () => new Date(0),
      runBudgetMs: 70_000,
    });
    // a: 29.999 s of 30 s, time left; b: 30 s of 30 s, none; c: 10 s of the 10.001 s left, some.
    expect({ seen, hadTime }).toStrictEqual({ seen: ['a.full', 'b.over', 'c.short'], hadTime: [1, 0, 1] });
  });
});
