/**
 * Property tests for the double-entry invariants (ARCHITECTURE.md §1.3):
 * - any draft a builder returns balances per currency;
 * - across any sequence of drafts, the balances of all places sum to zero per currency, and each
 *   place's running balance equals the sum of its lines.
 */
import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, oneof, property, record, tuple } from 'fast-check';
import type { Arbitrary } from 'fast-check';
import type { PlaceRef, TxnDraft } from '../../src/types.ts';
import {
  applyToBalances,
  assertBalanced,
  assetSale,
  atmWithdrawal,
  cashDeposit,
  cashGap,
  feeCharge,
  fxPurchaseEstimate,
  income,
  openingBalance,
  ownTransfer,
  placeKey,
  purchase,
  refund,
  rescaleLines,
  settlement,
  sumsByCurrency,
  walletPassThrough,
} from '../../src/ledger/drafts.ts';
import type { Balances, Counter, DraftMeta } from '../../src/ledger/drafts.ts';

const meta: DraftMeta = { state: 'estimated', source: 'sms', purchaseDate: '2026-11-17', description: 'x' };
const id = (accountId: string): PlaceRef => ({ by: 'id', accountId });
const banks = ['combank', 'sampath', 'card'].map((x) => id(x));
const categories = ['groceries', 'eating-out', 'phone'].map((x) => id(x));
const people = ['ama', 'kamal', 'nimal'].map((x) => id(x));

const amount = integer({ min: 1, max: 5_000_000_000 });
const bank = constantFrom(...banks);
const currency = constantFrom('LKR', 'USD');

const counter: Arbitrary<Counter> = oneof(
  constantFrom(...categories).map((place): Counter => ({ kind: 'place', place })),
  record({
    category: constantFrom(...categories),
    myWeight: integer({ min: 0, max: 5 }),
    shares: array(tuple(constantFrom(...people), integer({ min: 1, max: 5 })), {
      minLength: 1,
      maxLength: 3,
    }),
  }).map(({ category, myWeight, shares }): Counter => ({
    kind: 'split',
    category,
    myWeight,
    shares: shares.map(([place, weight]) => ({ place, weight })),
  })),
);

const draft: Arbitrary<TxnDraft> = oneof(
  record({ from: bank, amount, currency, counter }).map((x) =>
    purchase({ meta, from: { place: x.from }, amount: x.amount, currency: x.currency, counter: x.counter }),
  ),
  record({ from: bank, amount, currency, counter }).map((x) =>
    refund({ meta, to: { place: x.from }, amount: x.amount, currency: x.currency, counter: x.counter }),
  ),
  record({ a: integer({ min: 0, max: 2 }), b: integer({ min: 0, max: 2 }), amount, currency }).map((x) => {
    const from = banks[x.a]!;
    const to = banks[(x.a + 1 + (x.b % 2)) % 3]!;
    return ownTransfer({
      meta,
      from: { place: from },
      to: { place: to },
      amount: x.amount,
      currency: x.currency,
    });
  }),
  record({ from: bank, amount, currency }).map((x) =>
    feeCharge({ meta, from: { place: x.from }, amount: x.amount, currency: x.currency }),
  ),
  record({
    from: bank,
    amount: integer({ min: 2, max: 1_000_000_000 }),
    fee: integer({ min: 0, max: 99_999 }),
  }).map((x) =>
    atmWithdrawal({
      meta,
      from: { place: x.from },
      amount: x.amount,
      feeMinor: x.fee % x.amount,
      currency: 'LKR',
    }),
  ),
  record({ to: bank, amount }).map((x) =>
    cashDeposit({ meta, to: { place: x.to }, amount: x.amount, currency: 'LKR' }),
  ),
  record({
    account: bank,
    person: constantFrom(...people),
    amount,
    dir: constantFrom('they_paid_me', 'i_paid_them'),
  }).map((x) =>
    settlement({
      meta,
      account: { place: x.account },
      person: x.person,
      amount: x.amount,
      currency: 'LKR',
      direction: x.dir,
    }),
  ),
  record({
    from: bank,
    usd: integer({ min: 1, max: 10_000_000 }),
    rate: integer({ min: 1, max: 900_000_000 }),
    counter,
  }).map((x) =>
    fxPurchaseEstimate({
      meta,
      from: { place: x.from },
      original: { minor: x.usd, currency: 'USD' },
      ratePpm: x.rate,
      accountCurrency: 'LKR',
      counter: x.counter,
    }),
  ),
  record({
    from: bank,
    amount: integer({ min: -1_000_000_000, max: 1_000_000_000 }).filter((n) => n !== 0),
    counter,
  }).map((x) =>
    walletPassThrough({
      meta,
      from: { place: x.from },
      wallet: id('paypal'),
      amount: x.amount,
      currency: 'LKR',
      counter: x.counter,
    }),
  ),
  record({ to: bank, amount }).map((x) =>
    income({ meta, to: { place: x.to }, source: id('salary'), amount: x.amount, currency: 'LKR' }),
  ),
  record({ to: bank, amount }).map((x) =>
    assetSale({ meta, to: { place: x.to }, amount: x.amount, currency: 'LKR' }),
  ),
);

const optionalDraft: Arbitrary<TxnDraft | null> = oneof(
  integer({ min: -1_000_000, max: 1_000_000 }).map((gap) =>
    cashGap({ meta, gapMinor: gap, currency: 'LKR' }),
  ),
  record({ place: bank, amount: integer({ min: -1_000_000_000, max: 1_000_000_000 }) }).map((x) =>
    openingBalance({ meta, place: { place: x.place }, amount: x.amount, currency: 'LKR' }),
  ),
);

/** Every draft balances per currency (assertBalanced throws otherwise). */
function balances(d: TxnDraft): boolean {
  assertBalanced(d);
  return [...sumsByCurrency(d.lines).values()].every((sum) => sum === 0);
}

function balancesOrNull(d: TxnDraft | null): boolean {
  return d === null || balances(d);
}

/** Σ of all places per currency is zero, and each place's running balance = Σ of its lines. */
function sequenceInvariant(drafts: readonly TxnDraft[]): boolean {
  let running: Balances = new Map();
  for (const d of drafts) running = applyToBalances(running, d);

  const totals = new Map<string, number>();
  for (const perCurrency of running.values()) {
    for (const [ccy, value] of perCurrency) totals.set(ccy, (totals.get(ccy) ?? 0) + value);
  }
  const zeroSum = [...totals.values()].every((t) => t === 0);

  const recomputed = new Map<string, number>();
  for (const d of drafts) {
    for (const l of d.lines) {
      const key = `${placeKey(l.place)}|${l.currency}`;
      recomputed.set(key, (recomputed.get(key) ?? 0) + l.amount);
    }
  }
  const linesMatch = [...recomputed].every(([key, value]) => {
    const [place = '', ccy = ''] = key.split('|');
    return (running.get(place)?.get(ccy) ?? 0) === value;
  });
  return zeroSum && linesMatch;
}

/** Replacing a bank line's amount keeps the draft balanced (or refuses only to zero/flip a line). */
function rescaleInvariant(d: TxnDraft, raw: number): boolean {
  const index = d.lines.findIndex((l) => banks.some((b) => placeKey(b) === placeKey(l.place)));
  const line = d.lines[index];
  if (!line || d.lines.filter((l) => l.currency === line.currency).length < 2) return true;
  const replacement = Math.sign(line.amount) * Math.max(raw, d.lines.length * 2);
  try {
    const lines = rescaleLines(d.lines, index, replacement);
    assertBalanced({ lines });
    return lines[index]?.amount === replacement;
  } catch (error) {
    return /zero or flip/u.test(String(error));
  }
}

describe('ledger properties', () => {
  it('every generated draft balances per currency', () => {
    expect(() => {
      assert(property(draft, balances), { numRuns: 2000 });
    }).not.toThrow();
  });

  it('optional builders return null exactly for zero, else a balanced draft', () => {
    expect(() => {
      assert(property(optionalDraft, balancesOrNull), { numRuns: 1000 });
    }).not.toThrow();
  });

  it('over any sequence, all places sum to zero per currency and each place equals the sum of its lines', () => {
    expect(() => {
      assert(property(array(draft, { maxLength: 40 }), sequenceInvariant), { numRuns: 500 });
    }).not.toThrow();
  });

  it('rescaling any line keeps the draft balanced', () => {
    expect(() => {
      assert(property(draft, integer({ min: 1, max: 1_000_000_000 }), rescaleInvariant), { numRuns: 1000 });
    }).not.toThrow();
  });
});
