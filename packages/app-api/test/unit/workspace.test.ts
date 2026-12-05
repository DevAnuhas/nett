/**
 * Start over's pure parts (src/workspace.ts): the lines of what it keeps, and the reset body. What
 * each deleted line holds is the server's (workspace.startOverCountText, tested there and in the DB
 * tests). The typed phrase and its rule are @nett/core's (typed-phrase.ts), shared with the web.
 */
import { describe, expect, it } from 'vitest';
import { workspace } from '@nett/server';
import type { StartOverThingCounts } from '@nett/server/workspace.ts';
import { resetBody } from '../../src/schemas.ts';
import { countedLines, keptLines } from '../../src/workspace.ts';

/** Some of everything a light workspace holds. */
const COUNTS: StartOverThingCounts = {
  account: 2,
  category: 0,
  person: 2,
  transaction: 43,
  statement: 0,
  text: 0,
  photo: 0,
  question: 0,
  rule: 0,
  cap: 0,
  shared_bill: 0,
  income_source: 0,
  goal: 0,
  project: 0,
  investment: 0,
  cash_count: 0,
  alert: 0,
};

/** A savepoint as postgres.js runs one: the callback's own error comes back after the rollback. */
async function savepoint(fn: (tx: null) => Promise<StartOverThingCounts>): Promise<StartOverThingCounts> {
  return fn(null);
}

/** A savepoint whose rollback fails: its own error comes out, not the callback's. */
async function brokenSavepoint(
  fn: (tx: null) => Promise<StartOverThingCounts>,
): Promise<StartOverThingCounts> {
  try {
    return await fn(null);
  } catch {
    throw new Error('rollback failed');
  }
}

/** A savepoint that fails before the count runs (it could not be set). */
async function unsetSavepoint(): Promise<StartOverThingCounts> {
  throw new Error('savepoint not set');
}

async function counted(): Promise<StartOverThingCounts> {
  return COUNTS;
}

async function failing(): Promise<StartOverThingCounts> {
  throw new Error('sample counting failure');
}

describe('countedLines', () => {
  it('words the counts as the web does, and reports nothing', async () => {
    const reports: unknown[] = [];
    const lines = await countedLines(savepoint, counted, (error) => {
      reports.push(error);
    });
    expect([lines, reports]).toStrictEqual([workspace.startOverCountText(COUNTS), []]);
  });

  it('still gives every deleted line, with no summary, when the count fails, and reports it once', async () => {
    const reports: unknown[] = [];
    const lines = await countedLines(savepoint, failing, (error) => {
      reports.push(error);
    });
    expect(lines).toStrictEqual(workspace.startOverList('wiped').map((label) => ({ label, summary: null })));
    expect(reports).toStrictEqual([new Error('start over counts: sample counting failure')]);
  });

  it('fails the request when the savepoint fails before the count runs, and reports nothing', async () => {
    const reports: unknown[] = [];
    await expect(
      countedLines(unsetSavepoint, counted, (error) => {
        reports.push(error);
      }),
    ).rejects.toStrictEqual(new Error('savepoint not set'));
    expect(reports).toStrictEqual([]);
  });

  it('fails the request when the savepoint itself fails, and reports nothing', async () => {
    const reports: unknown[] = [];
    await expect(
      countedLines(brokenSavepoint, failing, (error) => {
        reports.push(error);
      }),
    ).rejects.toStrictEqual(new Error('rollback failed'));
    expect(reports).toStrictEqual([]);
  });
});

describe('keptLines', () => {
  it('lists what Start over keeps by label only, as the web does', () => {
    expect(keptLines()).toStrictEqual(workspace.startOverList('kept').map((label) => ({ label })));
  });
});

describe('resetBody', () => {
  it('takes the first day Nett counts and the typed phrase', () => {
    const body = { trackFrom: '2026-12-01', confirmation: 'Start over' };
    expect(resetBody.parse(body)).toStrictEqual(body);
  });

  it('refuses a missing or malformed day, a missing phrase and anything else', () => {
    const refused = [
      {},
      { confirmation: 'start over' },
      { trackFrom: '2026-12-01' },
      { trackFrom: null, confirmation: 'start over' },
      { trackFrom: '2026-12-1', confirmation: 'start over' },
      { trackFrom: '2026-12-01', confirmation: 1 },
      { trackFrom: '2026-12-01', confirmation: 'x'.repeat(101) },
      { trackFrom: '2026-12-01', confirmation: 'start over', keepAccounts: true },
    ];
    expect(refused.filter((body) => resetBody.safeParse(body).success)).toStrictEqual([]);
  });
});
