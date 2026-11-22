import { describe, expect, it } from 'vitest';
import { assert, integer, property, record } from 'fast-check';
import {
  computeSafeToSpend,
  explainSafeToSpend,
  PROVISIONAL_DAYS,
  spendableBalance,
  truncDiv,
} from '../../src/planning/index.ts';
import type { SafeToSpendInput } from '../../src/planning/index.ts';

const cycle = {
  startsOn: '2026-11-25',
  endsOn: '2026-12-24',
  incomeMinor: 25_000_000,
  savingsMinor: 5_000_000,
  reservedMinor: 4_000_000,
};

function input(over: Partial<SafeToSpendInput> = {}): SafeToSpendInput {
  return {
    today: '2026-12-02',
    cycle,
    spentBeforeTodayMinor: 2_000_000,
    spentTodayMinor: 0,
    spendableBalanceMinor: 50_000_000,
    ...over,
  };
}

interface Sample {
  income: number;
  savings: number;
  reserved: number;
  before: number;
  today: number;
  spendable: number;
  day: number;
}

/** The §5.8 invariants, checked for one random sample (cycle 25 Nov - 24 Dec, today in December). */
function invariantsHold(v: Sample): boolean {
  const r = computeSafeToSpend({
    today: `2026-12-${String(v.day).padStart(2, '0')}`,
    cycle: { ...cycle, incomeMinor: v.income, savingsMinor: v.savings, reservedMinor: v.reserved },
    spentBeforeTodayMinor: v.before,
    spentTodayMinor: v.today,
    spendableBalanceMinor: v.spendable,
  });
  const pool = v.income - v.savings - v.reserved;
  const left = pool - v.before;
  const daysLeft = r.daysLeft ?? 0;
  const overshoot = r.dailyBudgetMinor - v.today;
  const overByRight =
    overshoot < 0 ? r.overByMinor === -overshoot && r.todayMinor === 0 : r.overByMinor === null;
  return (
    r.poolMinor === pool &&
    r.todayMinor >= 0 &&
    r.todayMinor <= Math.max(0, v.spendable) &&
    daysLeft >= 1 &&
    Math.abs(r.dailyBudgetMinor * daysLeft) <= Math.abs(left) &&
    Math.abs(left - r.dailyBudgetMinor * daysLeft) < daysLeft &&
    overByRight &&
    r.remainingMinor === pool - v.before - v.today
  );
}

function todayAfter(spentTodayMinor: number): number {
  return computeSafeToSpend(input({ spentTodayMinor })).todayMinor;
}

describe('truncDiv', () => {
  it('rounds toward zero', () => {
    expect(truncDiv(7, 2)).toBe(3);
    expect(truncDiv(-7, 2)).toBe(-3);
    expect(truncDiv(-1, 30)).toBe(0);
  });
});

describe('computeSafeToSpend with a cycle', () => {
  it('follows ARCHITECTURE.md §5.8 exactly', () => {
    // pool = 250,000 - 50,000 - 40,000 = 160,000; spent = 20,000; daysLeft = 24 - 2 + 1 = 23
    // dailyBudget = floor(14,000,000 / 23) = 608,695 (Rs 6,086.95)
    const r = computeSafeToSpend(input({ spentTodayMinor: 100_000 }));
    expect(r).toStrictEqual({
      provisional: false,
      poolMinor: 16_000_000,
      spentMinor: 2_100_000,
      remainingMinor: 13_900_000,
      daysLeft: 23,
      dailyBudgetMinor: 608_695,
      todayMinor: 508_695,
      overByMinor: null,
      limitedByBalance: false,
    });
  });

  it('is never more than the spendable balance', () => {
    const r = computeSafeToSpend(input({ spendableBalanceMinor: 12_345 }));
    expect(r.todayMinor).toBe(12_345);
    expect(r.limitedByBalance).toBe(true);
  });

  it('is zero (never negative) with a negative spendable balance', () => {
    expect(computeSafeToSpend(input({ spendableBalanceMinor: -500 })).todayMinor).toBe(0);
  });

  it('reports overBy when today’s spending passes the daily budget', () => {
    const r = computeSafeToSpend(input({ spentTodayMinor: 700_000 }));
    expect(r.todayMinor).toBe(0);
    expect(r.overByMinor).toBe(700_000 - 608_695);
  });

  it('has no overBy when spending exactly equals the budget', () => {
    const r = computeSafeToSpend(input({ spentTodayMinor: 608_695 }));
    expect(r.todayMinor).toBe(0);
    expect(r.overByMinor).toBeNull();
  });

  it('keeps daysLeft at 1 on the last day and after the cycle ends', () => {
    expect(computeSafeToSpend(input({ today: '2026-12-24' })).daysLeft).toBe(1);
    expect(computeSafeToSpend(input({ today: '2026-12-30' })).daysLeft).toBe(1);
  });

  it('counts the first day of the cycle fully', () => {
    const r = computeSafeToSpend(input({ today: '2026-11-25', spentBeforeTodayMinor: 0 }));
    expect(r.daysLeft).toBe(30);
    expect(r.dailyBudgetMinor).toBe(533_333);
  });

  it('floors a negative remainder toward zero and reports it as overBy', () => {
    // pool - spent = -1,000.00 over 23 days -> -4,347.82... -> -4,347 (toward zero)
    const r = computeSafeToSpend(input({ spentBeforeTodayMinor: 16_100_000 }));
    expect(r.dailyBudgetMinor).toBe(-4347);
    expect(r.todayMinor).toBe(0);
    expect(r.overByMinor).toBe(4347);
  });

  it('holds its invariants for any inputs', () => {
    const minor = integer({ min: -1_000_000_000, max: 1_000_000_000 });
    const positive = integer({ min: 0, max: 1_000_000_000 });
    assert(
      property(
        record({
          income: positive,
          savings: positive,
          reserved: positive,
          before: minor,
          today: minor,
          spendable: minor,
          day: integer({ min: 1, max: 31 }),
        }),
        invariantsHold,
      ),
    );
  });

  it('never rises when more is spent today', () => {
    assert(
      property(integer({ min: 0, max: 50_000_000 }), integer({ min: 0, max: 50_000_000 }), (a, b) => {
        expect(todayAfter(Math.max(a, b))).toBeLessThanOrEqual(todayAfter(Math.min(a, b)));
      }),
    );
  });
});

describe('computeSafeToSpend without a cycle (provisional)', () => {
  it('spreads the spendable balance over 30 days', () => {
    const r = computeSafeToSpend(input({ cycle: null, spendableBalanceMinor: 3_000_099 }));
    expect(PROVISIONAL_DAYS).toBe(30);
    expect(r).toStrictEqual({
      provisional: true,
      poolMinor: null,
      spentMinor: null,
      remainingMinor: null,
      daysLeft: null,
      dailyBudgetMinor: 100_003,
      todayMinor: 100_003,
      overByMinor: null,
      limitedByBalance: false,
    });
  });
  it('is zero for a negative balance', () => {
    expect(computeSafeToSpend(input({ cycle: null, spendableBalanceMinor: -3_000_000 })).todayMinor).toBe(0);
  });
});

describe('spendableBalance', () => {
  it('adds spendable money places and subtracts what is owed on cards', () => {
    expect(
      spendableBalance([
        { kind: 'bank', isSpendable: true, balanceKnown: true, balanceMinor: 10_000_000 },
        { kind: 'bank', isSpendable: false, balanceKnown: true, balanceMinor: 50_000_000 },
        { kind: 'cash', isSpendable: true, balanceKnown: true, balanceMinor: 500_000 },
        { kind: 'wallet', isSpendable: true, balanceKnown: true, balanceMinor: 0 },
        { kind: 'credit_card', isSpendable: false, balanceKnown: true, balanceMinor: -2_500_000 },
        { kind: 'credit_card', isSpendable: true, balanceKnown: true, balanceMinor: 100_000 },
        { kind: 'investment', isSpendable: true, balanceKnown: true, balanceMinor: 99_000_000 },
        { kind: 'person', isSpendable: true, balanceKnown: true, balanceMinor: 99_000_000 },
      ]),
    ).toBe(10_000_000 + 500_000 - 2_500_000);
  });
  it('can go negative when cards owe more than the accounts hold', () => {
    expect(
      spendableBalance([
        { kind: 'bank', isSpendable: true, balanceKnown: true, balanceMinor: 100 },
        { kind: 'credit_card', isSpendable: false, balanceKnown: true, balanceMinor: -300 },
      ]),
    ).toBe(-200);
  });
  it('leaves out a money place whose balance is not known (SMS movement only), however large', () => {
    expect(
      spendableBalance([
        { kind: 'bank', isSpendable: true, balanceKnown: true, balanceMinor: 6_000_000 },
        { kind: 'bank', isSpendable: true, balanceKnown: false, balanceMinor: 20_854_976 },
        { kind: 'bank', isSpendable: true, balanceKnown: false, balanceMinor: -5_297_749 },
      ]),
    ).toBe(6_000_000);
  });
  it('still subtracts what a card owes even when the card has no statement yet', () => {
    expect(
      spendableBalance([
        { kind: 'bank', isSpendable: true, balanceKnown: true, balanceMinor: 6_000_000 },
        { kind: 'credit_card', isSpendable: false, balanceKnown: false, balanceMinor: -1_000_000 },
      ]),
    ).toBe(5_000_000);
  });
});

describe('explainSafeToSpend', () => {
  it('explains a normal day', () => {
    const r = computeSafeToSpend(input());
    expect(
      explainSafeToSpend(r, {
        currency: 'LKR',
        endsOn: '2026-12-24',
        overdue: false,
        spendableMinor: 50_000_000,
      }),
    ).toBe(
      'Rs 6,086.95 a day until 24 Dec: Rs 140,000.00 left of this cycle after savings and set-asides, over 23 days.',
    );
  });
  it('explains an overspent day', () => {
    const r = computeSafeToSpend(input({ spentTodayMinor: 700_000 }));
    expect(
      explainSafeToSpend(r, {
        currency: 'LKR',
        endsOn: '2026-12-24',
        overdue: false,
        spendableMinor: 50_000_000,
      }),
    ).toBe('You are Rs 913.05 over today’s Rs 6,086.95; the rest of the cycle shrinks to cover it.');
  });
  it('explains a late payday', () => {
    const r = computeSafeToSpend(input({ today: '2026-12-27' }));
    expect(
      explainSafeToSpend(r, {
        currency: 'LKR',
        endsOn: '2026-12-24',
        overdue: true,
        spendableMinor: 50_000_000,
      }),
    ).toBe(
      'Payday is late: Rs 140,000.00 is left of the last cycle, so that is today’s limit until money comes in.',
    );
  });
  it('explains the provisional number', () => {
    const r = computeSafeToSpend(input({ cycle: null, spendableBalanceMinor: 3_000_099 }));
    expect(
      explainSafeToSpend(r, { currency: 'LKR', endsOn: null, overdue: false, spendableMinor: 3_000_099 }),
    ).toBe('No recent payday seen, so this is your spendable Rs 30,000.99 spread over 30 days.');
  });
  it('explains a used-up cycle', () => {
    const r = computeSafeToSpend(input({ spentBeforeTodayMinor: 16_100_000 }));
    expect(
      explainSafeToSpend(r, {
        currency: 'LKR',
        endsOn: '2026-12-24',
        overdue: false,
        spendableMinor: 50_000_000,
      }),
    ).toBe('This cycle’s money is used up: you are Rs 1,000.00 past it until the next payday.');
  });
  it('explains a number held down by empty accounts', () => {
    const r = computeSafeToSpend(input({ spendableBalanceMinor: 10_000 }));
    expect(
      explainSafeToSpend(r, {
        currency: 'LKR',
        endsOn: '2026-12-24',
        overdue: false,
        spendableMinor: 10_000,
      }),
    ).toBe('Your budget allows more today, but your spendable accounts hold only Rs 100.00.');
  });
});
