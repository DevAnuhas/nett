/**
 * Import planner properties: for any self-consistent statement and any set of pending estimates,
 * the plan reconciles to the closing balance, every row is accounted for exactly once, matches
 * are one-to-one, and every created transaction balances with its statement line equal to the row.
 */
import { describe, expect, it } from 'vitest';
import { array, assert, boolean, constantFrom, integer, property, record } from 'fast-check';
import type { Arbitrary } from 'fast-check';
import { assertBalanced } from '../../src/ledger/drafts.ts';
import { addDays } from '../../src/ledger/dates.ts';
import { planImport } from '../../src/reconcile/import-plan.ts';
import type { RowClass } from '../../src/types.ts';
import { BANK, context, estimate, importInput, statement } from './fixtures.ts';
import type { RowSpec } from './fixtures.ts';

const classes: RowClass[] = [
  { kind: 'unknown' },
  { kind: 'card_purchase', merchant: 'SAMPLE CAFE', channel: 'pos' },
  { kind: 'fee', label: 'FEE', relatedPayee: 'K PERERA' },
  { kind: 'interest', label: 'INTEREST' },
  { kind: 'tax', label: 'TAX', credit: false },
  { kind: 'atm_withdrawal', location: 'ATM' },
  { kind: 'cash_deposit', location: 'CRM' },
  { kind: 'reversal', merchant: 'SAMPLE CAFE' },
  { kind: 'wallet', wallet: 'PAYPAL', merchant: 'SAMPLE SHOP' },
  { kind: 'transfer', counterparty: 'K PERERA' },
];

const rowSpec: Arbitrary<RowSpec> = record({
  day: integer({ min: 1, max: 30 }),
  amount: integer({ min: -2_000_000, max: 2_000_000 }).filter((n) => n !== 0),
  cls: constantFrom(...classes),
  valueShift: integer({ min: -3, max: 0 }),
}).map(({ day, amount, cls, valueShift }) => {
  const date = `2026-11-${String(day).padStart(2, '0')}`;
  return {
    date,
    desc: cls.kind === 'transfer' ? 'K PERERA' : 'PURCHASE SAMPLE CAFE',
    amount,
    cls,
    valueDate: addDays(date, valueShift),
  };
});

const scenario = record({
  opening: integer({ min: -5_000_000, max: 5_000_000 }),
  specs: array(rowSpec, { maxLength: 25 }),
  estimates: array(
    record({
      day: integer({ min: -10, max: 40 }),
      amount: integer({ min: -2_000_000, max: 2_000_000 }).filter((n) => n !== 0),
      fromRow: boolean(),
    }),
    { maxLength: 10 },
  ),
  first: boolean(),
});

type Scenario = typeof scenario extends Arbitrary<infer T> ? T : never;

function reconcilesExactly(s: Scenario): boolean {
  const specs = s.specs.toSorted((a, b) => (a.date < b.date ? -1 : Number(a.date > b.date)));
  const st = statement(s.opening, specs);
  const pending = s.estimates.map((e, i) => {
    const row = specs[i % Math.max(specs.length, 1)];
    const amount = e.fromRow && row ? row.amount : e.amount;
    return estimate({ amount, purchaseDate: addDays('2026-11-01', e.day), accountId: BANK });
  });
  const plan = planImport(
    importInput(st, {
      rowClasses: specs.map((r) => r.cls ?? { kind: 'unknown' }),
      ledger: s.first
        ? { hasReconciled: false, clearedTotal: 0, latestCheckpoint: null }
        : {
            hasReconciled: true,
            clearedTotal: s.opening,
            latestCheckpoint: { asOf: '2026-10-31', balance: s.opening },
          },
      pending,
      wallets: new Map([['PAYPAL', 'wallet-paypal']]),
      context: context({ fees: { dispenseUnitMinor: 10_000, knownRemaindersMinor: [3000], learned: [] } }),
    }),
  );
  if (plan.status !== 'reconciled') return false;
  const seqs = plan.rows.map((r) => r.seq);
  const accounted = new Set([
    ...plan.matches.map((m) => m.rowSeq),
    ...plan.pairings.map((p) => p.rowSeq),
    ...plan.created.flatMap((t) => (t.rowSeq === null ? [] : [t.rowSeq])),
  ]);
  const oneToOne = new Set(plan.matches.map((m) => m.lineId)).size === plan.matches.length;
  for (const t of plan.created) {
    assertBalanced(t.draft);
    const backed = t.draft.lines.filter((l) => l.statementRowSeq !== undefined);
    const row = st.rows[t.rowSeq ?? -1];
    if (backed.length !== 1 || backed[0]?.amount !== row?.amount) return false;
  }
  if (plan.opening?.plug) assertBalanced(plan.opening.plug);
  return (
    plan.expectedClearedTotal === st.closing &&
    seqs.length === st.rows.length &&
    accounted.size === seqs.length &&
    seqs.every((q) => accounted.has(q)) &&
    oneToOne
  );
}

describe('import planner properties', () => {
  it('reconciles any self-consistent statement exactly, accounting for each row once', () => {
    expect(() => {
      assert(property(scenario, reconcilesExactly), { numRuns: 400 });
    }).not.toThrow();
  });
});
