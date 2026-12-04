/**
 * The import locks only the Unassigned lines a statement could match (review-24). That set must
 * never leave out a line the matcher would pair: for any rows and lines, every line
 * `matchEstimates` matches is `withinReach`.
 */
import { describe, expect, it } from 'vitest';
import { array, assert, boolean, constantFrom, integer, property, record } from 'fast-check';
import { addDays } from '../../src/ledger/dates.ts';
import {
  matchEstimates,
  REACH_TOLERANCE_PERCENT,
  unassignedReach,
  withinReach,
} from '../../src/reconcile/matching.ts';
import type { PendingLine } from '../../src/reconcile/types.ts';

const DESCRIPTIONS = ['PURCHASE SAMPLE CAFE', 'SAMPLE CAFE', 'SAMPLE BAKERY', 'TRANSFER K PERERA'];

const rows = array(
  record({
    day: integer({ min: 1, max: 30 }),
    valueShift: integer({ min: -3, max: 2 }),
    hasValue: boolean(),
    amount: integer({ min: -500_000, max: 500_000 }).filter((n) => n !== 0),
    description: constantFrom(...DESCRIPTIONS),
  }),
  { maxLength: 12 },
).map((specs) =>
  specs.map((s, seq) => {
    const txnDate = `2026-11-${String(s.day).padStart(2, '0')}`;
    return {
      seq,
      txnDate,
      valueDate: s.hasValue ? addDays(txnDate, s.valueShift) : null,
      amount: s.amount,
      description: s.description,
      merchant: null,
    };
  }),
);

/** Lines near the rows, so matches (exact, fx and mismatch) actually happen. */
const lines = array(
  record({
    day: integer({ min: -12, max: 42 }),
    amount: integer({ min: -550_000, max: 550_000 }).filter((n) => n !== 0),
    fx: boolean(),
    currency: constantFrom('LKR', 'LKR', 'LKR', 'USD'),
    description: constantFrom(...DESCRIPTIONS),
  }),
  { maxLength: 12 },
).map((specs) =>
  specs.map((s, i): PendingLine => ({
    lineId: `line-${String(i)}`,
    transactionId: `txn-${String(i)}`,
    accountId: 'unassigned',
    onUnassigned: true,
    amount: s.amount,
    currency: s.currency,
    purchaseDate: addDays('2026-11-01', s.day),
    createdAt: '2026-11-01T00:00:00Z',
    merchant: null,
    description: s.description,
    kind: 'purchase',
    state: 'estimated',
    source: 'photo',
    original: s.fx ? { minor: Math.abs(s.amount), currency: 'USD' } : null,
    lines: [],
  })),
);

type Rows = Parameters<typeof matchEstimates>[0];

/** Whether the reach holds every line the matcher pairs (none at all when there is no reach). */
function covers(rs: Rows, ls: PendingLine[]): boolean {
  const reach = unassignedReach(rs, 'LKR');
  const matched = matchEstimates(rs, ls, 'LKR').map((m) => m.line);
  if (reach === null) return matched.length === 0;
  return matched.every((line) => withinReach(line, reach));
}

/** The reach of one statement row; it has one. */
function reachOf(row: { txnDate: string; valueDate: string | null; amount: number }) {
  const reach = unassignedReach([row], 'LKR');
  if (reach === null) throw new Error('a statement with a row has a reach');
  return reach;
}

describe('unassignedReach', () => {
  it('reaches every Unassigned line the matcher pairs with a row', () => {
    assert(
      property(rows, lines, (rs, ls) => covers(rs, ls)),
      { numRuns: 500 },
    );
  });

  it('spans the earliest window start to the latest window end, value dates included', () => {
    const reach = unassignedReach(
      [
        { txnDate: '2026-11-10', valueDate: '2026-11-08', amount: -85_000 },
        { txnDate: '2026-11-20', valueDate: null, amount: 50_000 },
      ],
      'LKR',
    );
    expect(reach).toStrictEqual({
      currency: 'LKR',
      from: '2026-11-02',
      to: '2026-11-21',
      amounts: [-85_000, 50_000],
      tolerancePercent: REACH_TOLERANCE_PERCENT,
    });
  });

  const LINE = { currency: 'LKR', amount: -50_000, purchaseDate: '2026-11-17' };
  it.each<[string, Partial<typeof LINE>, boolean]>([
    ['the same amount, in the window', {}, true],
    ['an amount 10 % off', { amount: -55_000 }, true],
    ['another amount', { amount: -300_000 }, false],
    ['the other sign', { amount: 50_000 }, false],
    ['another currency', { currency: 'USD' }, false],
    ['a day before the window', { purchaseDate: '2026-11-11' }, false],
  ])('for a -Rs 500.00 row on 18 Nov, reaches a receipt with %s: %s', (_what, change, reached) => {
    const reach = reachOf({ txnDate: '2026-11-18', valueDate: null, amount: -50_000 });
    expect(withinReach({ ...LINE, ...change }, reach)).toBe(reached);
  });

  it('reaches nothing for a statement with no rows', () => {
    expect(unassignedReach([], 'LKR')).toBeNull();
  });
});
