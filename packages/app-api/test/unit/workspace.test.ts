/**
 * Start over's pure parts (src/workspace.ts): the lines of what it deletes and keeps, with their row
 * counts, and the reset body. The typed phrase and its rule are @nett/core's (typed-phrase.ts),
 * shared with the web.
 */
import { describe, expect, it } from 'vitest';
import { workspace } from '@nett/server';
import { resetBody } from '../../src/schemas.ts';
import { keptLines, wipedLines } from '../../src/workspace.ts';

describe('wipedLines and keptLines', () => {
  const counts = {
    wiped: [
      { table: 'transactions', rows: 10 },
      { table: 'ledger_lines', rows: 21 },
      { table: 'accounts', rows: 3 },
      { table: 'account_aliases', rows: 2 },
      { table: 'some_new_table', rows: 7 },
    ],
    kept: [
      { table: 'devices', rows: 1 },
      { table: 'ingest_rate', rows: 2 },
      { table: 'audit_log', rows: 40 },
      { table: 'profiles', rows: 1 },
    ],
  };

  it('lists every line the web shows, in its order: deletes with the rows of their tables', () => {
    const wiped = wipedLines(counts);
    expect(wiped.map((l) => l.label)).toStrictEqual(workspace.startOverList('wiped'));
    expect(Object.fromEntries(wiped.map((l) => [l.label, l.rows]))).toMatchObject({
      'Your accounts, categories and people': 5,
      'Every transaction': 31,
      'Questions and rules': 0,
    });
  });

  it('lists what Start over keeps by label only: its rows are counters and the log (review-32)', () => {
    expect(keptLines()).toStrictEqual(workspace.startOverList('kept').map((label) => ({ label })));
  });

  it('gives a table no line names to no line (a DB test keeps the list and the schema equal)', () => {
    const total = wipedLines(counts).reduce((sum, l) => sum + l.rows, 0);
    expect(total).toBe(36);
  });
});

describe('resetBody', () => {
  it('takes the first day nett counts and the typed phrase', () => {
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
