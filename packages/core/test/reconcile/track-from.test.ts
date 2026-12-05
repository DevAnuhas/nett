/**
 * Importing from the first day Nett counts (profiles.track_from): rows before it are left out and
 * the statement opens with the running balance at the end of the day before, so what is imported
 * still adds up to the cent with itself.
 */
import { describe, expect, it } from 'vitest';
import { array, assert, integer, property, record } from 'fast-check';
import { selfCheck, statementFrom } from '../../src/reconcile/index.ts';
import type { ParsedStatement, StatementRow } from '../../src/types.ts';

function statement(
  rows: { date: string; amount: number; printed?: boolean }[],
  opening = 1_000_000,
): ParsedStatement {
  let running = opening;
  const parsed: StatementRow[] = rows.map((r, i) => {
    running += r.amount;
    return {
      seq: i,
      txnDate: r.date,
      valueDate: r.date,
      description: `ROW ${i + 1}`,
      amount: r.amount,
      balance: r.printed === false ? null : running,
    };
  });
  return {
    bankCode: 'testbank',
    format: 'test-v1',
    account: { kind: 'account_number', value: '8000000001' },
    currency: 'LKR',
    periodStart: rows[0]?.date ?? '2026-10-01',
    periodEnd: rows.at(-1)?.date ?? '2026-11-30',
    opening,
    closing: running,
    openingDerived: false,
    closingDerived: false,
    rows: parsed,
  };
}

const SPANNING = statement([
  { date: '2026-10-20', amount: -10_000 },
  { date: '2026-10-31', amount: -2500 },
  { date: '2026-11-01', amount: -4000 },
  { date: '2026-11-15', amount: 50_000 },
]);

describe('statementFrom', () => {
  it('leaves a statement alone without a start date, or when nothing is before it', () => {
    expect([statementFrom(SPANNING, null), statementFrom(SPANNING, '2026-10-01')]).toStrictEqual([
      { kind: 'all', statement: SPANNING },
      { kind: 'all', statement: SPANNING },
    ]);
  });

  it('opens with the running balance at the end of the day before the start, and keeps the rest', () => {
    const tracked = statementFrom(SPANNING, '2026-11-01');
    expect(tracked).toStrictEqual({
      kind: 'from',
      before: 2,
      statement: {
        ...SPANNING,
        periodStart: '2026-11-01',
        opening: 987_500,
        openingDerived: true,
        rows: SPANNING.rows.slice(2).map((r, i) => Object.assign(structuredClone(r), { seq: i })),
      },
    });
  });

  it('uses the computed balance where the last earlier row prints none', () => {
    const quiet = statement([
      { date: '2026-10-20', amount: -10_000 },
      { date: '2026-10-31', amount: -2500, printed: false },
      { date: '2026-11-02', amount: -4000 },
    ]);
    expect(statementFrom(quiet, '2026-11-01')).toMatchObject({
      kind: 'from',
      statement: { opening: 987_500 },
    });
  });

  it('starts the period on the start date when the statement began earlier with nothing before it', () => {
    const later = statement([{ date: '2026-11-03', amount: -4000 }]);
    const tracked = statementFrom({ ...later, periodStart: '2026-10-01' }, '2026-11-01');
    expect(tracked).toStrictEqual({
      kind: 'from',
      before: 0,
      statement: { ...later, periodStart: '2026-11-01', openingDerived: true },
    });
  });

  it('keeps a statement that ends on or after the start but has no rows from it: its closing is the start balance', () => {
    const quietNovember = {
      ...statement([{ date: '2026-10-20', amount: -10_000 }]),
      periodEnd: '2026-11-05',
    };
    expect(statementFrom(quietNovember, '2026-11-01')).toStrictEqual({
      kind: 'from',
      before: 1,
      statement: {
        ...quietNovember,
        periodStart: '2026-11-01',
        opening: 990_000,
        openingDerived: true,
        rows: [],
      },
    });
  });

  it('says a statement that ends before the start has nothing to import', () => {
    const october = statement([
      { date: '2026-10-20', amount: -10_000 },
      { date: '2026-10-31', amount: -2500 },
    ]);
    expect(statementFrom(october, '2026-11-01')).toStrictEqual({ kind: 'before_start', before: 2 });
  });
});

/** Random consistent statements over October and November, and a random start date in between. */
const DAYS = Array.from({ length: 61 }, (_, i) =>
  new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
);
const rowsArb = array(
  record({ day: integer({ min: 0, max: 60 }), amount: integer({ min: -500_000, max: 500_000 }) }),
  {
    maxLength: 25,
  },
);

function sorted(rows: { day: number; amount: number }[]): { date: string; amount: number }[] {
  return rows
    .filter((r) => r.amount !== 0)
    .toSorted((a, b) => a.day - b.day)
    .map((r) => ({ date: DAYS[r.day] ?? '2026-10-01', amount: r.amount }));
}

/** What is imported adds up with itself, opens with the balance the day before, and closes as the file did. */
function exactFrom(rows: { day: number; amount: number }[], startDay: number, opening: number): boolean {
  const full = statement(sorted(rows), opening);
  const start = DAYS[startDay] ?? '2026-11-01';
  const tracked = statementFrom(full, start);
  const before = full.rows.filter((r) => r.txnDate < start);
  const openingThen = opening + before.reduce((sum, r) => sum + r.amount, 0);
  if (tracked.kind === 'before_start') return full.periodEnd < start && before.length === full.rows.length;
  if (tracked.kind === 'all') return before.length === 0 && full.periodStart >= start;
  const s = tracked.statement;
  return (
    selfCheck(s).ok &&
    s.opening === openingThen &&
    s.closing === full.closing &&
    s.rows.every((r, i) => r.txnDate >= start && r.seq === i) &&
    s.rows.length + tracked.before === full.rows.length &&
    s.periodStart === start
  );
}

describe('importing from a start date stays exact (property)', () => {
  it('holds for any consistent statement and any start date', () => {
    assert(
      property(
        rowsArb,
        integer({ min: 0, max: 60 }),
        integer({ min: -1_000_000, max: 5_000_000 }),
        (rows, day, opening) => exactFrom(rows, day, opening),
      ),
      { numRuns: 500 },
    );
  });
});
