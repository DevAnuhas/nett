import { describe, expect, it } from 'vitest';
import { assert, constantFrom, integer, property } from 'fast-check';
import {
  CYCLE_DEDUPE_DAYS,
  cycleEndDate,
  daysBetween,
  fromEpochDay,
  nextPayday,
  PlanningError,
  proposeSavings,
  salaryProfileFor,
  shouldOpenCycle,
} from '../../src/planning/index.ts';
import type { IncomeCandidate, SalaryProfile } from '../../src/planning/index.ts';

function paydayGap(epochDay: number, expectedDay: number): number {
  const start = fromEpochDay(epochDay);
  return daysBetween(start, nextPayday(start, expectedDay));
}

function isWholeRupeesWithinIncome(minor: number, bps: number): boolean {
  const p = proposeSavings({ mode: 'percent', value: bps, income: { minor, currency: 'LKR' } });
  return p >= 0 && p <= minor && p % 100 === 0;
}

function endsOnOrAfterStart(epochDay: number, expectedDay: number | null, defaultCycleDays: number): boolean {
  const startsOn = fromEpochDay(epochDay);
  return daysBetween(startsOn, cycleEndDate({ startsOn, expectedDay, defaultCycleDays })) >= 0;
}

describe('nextPayday', () => {
  it('is the expected day next month when salary lands on time', () => {
    expect(nextPayday('2026-11-25', 25)).toBe('2026-12-25');
  });
  it('clamps to the end of a short month', () => {
    expect(nextPayday('2026-01-31', 31)).toBe('2026-02-28');
    expect(nextPayday('2024-01-31', 31)).toBe('2024-02-29');
    expect(nextPayday('2026-03-30', 30)).toBe('2026-04-30');
    expect(nextPayday('2026-02-28', 31)).toBe('2026-03-31');
  });
  it('treats a salary a few days early as this month’s payday', () => {
    expect(nextPayday('2026-11-20', 25)).toBe('2026-12-25');
  });
  it('treats a salary a few days late as last month’s payday', () => {
    expect(nextPayday('2026-12-02', 25)).toBe('2026-12-25');
  });
  it('handles a payday on the 1st landing on the last day of the previous month', () => {
    expect(nextPayday('2026-11-30', 1)).toBe('2027-01-01');
  });
  it('rejects an expected day outside 1-31', () => {
    expect(() => nextPayday('2026-11-25', 0)).toThrow(PlanningError);
    expect(() => nextPayday('2026-11-25', 32)).toThrow(PlanningError);
  });
  it('always lands 12 to 46 days after the start', () => {
    assert(
      property(integer({ min: 18_000, max: 30_000 }), integer({ min: 1, max: 31 }), (day, expected) => {
        const gap = paydayGap(day, expected);
        expect(gap).toBeGreaterThanOrEqual(12);
        expect(gap).toBeLessThanOrEqual(46);
      }),
    );
  });
});

describe('cycleEndDate', () => {
  it('ends the day before the next expected payday', () => {
    expect(cycleEndDate({ startsOn: '2026-11-25', expectedDay: 25, defaultCycleDays: 30 })).toBe(
      '2026-12-24',
    );
    expect(cycleEndDate({ startsOn: '2026-01-31', expectedDay: 31, defaultCycleDays: 30 })).toBe(
      '2026-02-27',
    );
  });
  it('uses the default cycle length without an expected day', () => {
    expect(cycleEndDate({ startsOn: '2026-11-25', expectedDay: null, defaultCycleDays: 30 })).toBe(
      '2026-12-24',
    );
    expect(cycleEndDate({ startsOn: '2026-02-01', expectedDay: null, defaultCycleDays: 7 })).toBe(
      '2026-02-07',
    );
  });
  it('rejects a default length outside 7-45', () => {
    expect(() => cycleEndDate({ startsOn: '2026-11-25', expectedDay: null, defaultCycleDays: 6 })).toThrow(
      PlanningError,
    );
  });
  it('never ends before it starts', () => {
    assert(
      property(
        integer({ min: 18_000, max: 30_000 }),
        constantFrom(null, 1, 15, 28, 29, 30, 31),
        integer({ min: 7, max: 45 }),
        endsOnOrAfterStart,
      ),
    );
  });
});

describe('shouldOpenCycle', () => {
  it('opens the first cycle', () => {
    expect(shouldOpenCycle('2026-11-25', [])).toBe(true);
  });
  it('refuses when a cycle started within the dedupe window', () => {
    expect(shouldOpenCycle('2026-11-25', ['2026-11-25'])).toBe(false);
    expect(shouldOpenCycle('2026-11-25', ['2026-11-16'])).toBe(false);
    expect(CYCLE_DEDUPE_DAYS).toBe(10);
  });
  it('opens when the last cycle started 10 or more days earlier', () => {
    expect(shouldOpenCycle('2026-11-25', ['2026-11-15'])).toBe(true);
    expect(shouldOpenCycle('2026-11-25', ['2026-10-25'])).toBe(true);
  });
  it('never reopens history behind a newer cycle', () => {
    expect(shouldOpenCycle('2026-10-25', ['2026-11-25'])).toBe(false);
  });
});

describe('proposeSavings', () => {
  const income = { minor: 25_012_345, currency: 'LKR' };
  it('is zero for mode none', () => {
    expect(proposeSavings({ mode: 'none', value: 5000, income })).toBe(0);
  });
  it('proposes the fixed amount as entered', () => {
    expect(proposeSavings({ mode: 'fixed', value: 5_000_050, income })).toBe(5_000_050);
  });
  it('caps a fixed amount at the income', () => {
    expect(proposeSavings({ mode: 'fixed', value: 99_000_000, income })).toBe(25_012_345);
  });
  it('rounds a percentage down to the rupee', () => {
    // 20% of Rs 250,123.45 = Rs 50,024.69 -> Rs 50,024.00
    expect(proposeSavings({ mode: 'percent', value: 2000, income })).toBe(5_002_400);
  });
  it('rounds to whole units of the income currency', () => {
    expect(
      proposeSavings({ mode: 'percent', value: 3333, income: { minor: 100_000, currency: 'JPY' } }),
    ).toBe(33_330);
  });
  it('proposes nothing for zero or negative income', () => {
    expect(proposeSavings({ mode: 'fixed', value: 100, income: { minor: 0, currency: 'LKR' } })).toBe(0);
    expect(proposeSavings({ mode: 'percent', value: 100, income: { minor: -500, currency: 'LKR' } })).toBe(0);
  });
  it('never exceeds the income and is a whole number of rupees in percent mode', () => {
    assert(
      property(
        integer({ min: 0, max: 10_000_000_000 }),
        integer({ min: 0, max: 10_000 }),
        isWholeRupeesWithinIncome,
      ),
    );
  });
  it('rejects percentages above 100%', () => {
    expect(() => proposeSavings({ mode: 'percent', value: 10_001, income })).toThrow(PlanningError);
  });
});

describe('salaryProfileFor', () => {
  const salary: SalaryProfile = {
    accountId: 'salary',
    isSalary: true,
    payerPattern: 'SAMPLE EMPLOYER',
    expectedMinor: 25_000_000,
  };
  const freelance: SalaryProfile = {
    accountId: 'freelance',
    isSalary: false,
    payerPattern: null,
    expectedMinor: null,
  };
  const base: IncomeCandidate = {
    incomeAccountId: 'salary',
    incomeRole: null,
    amount: { minor: 25_000_000, currency: 'LKR' },
    description: 'SALARY NOV',
    merchant: null,
  };
  const profiles = [salary, freelance];

  it('accepts income on a salary source', () => {
    expect(salaryProfileFor(base, profiles, 'LKR')?.accountId).toBe('salary');
  });
  it('refuses income on a source marked as not salary', () => {
    expect(salaryProfileFor({ ...base, incomeAccountId: 'freelance' }, profiles, 'LKR')).toBeNull();
  });
  it('refuses interest even when it looks like salary', () => {
    expect(
      salaryProfileFor({ ...base, incomeAccountId: 'int', incomeRole: 'interest' }, profiles, 'LKR'),
    ).toBeNull();
  });
  it('refuses zero or negative income (a reversal)', () => {
    expect(
      salaryProfileFor({ ...base, amount: { minor: -100, currency: 'LKR' } }, profiles, 'LKR'),
    ).toBeNull();
  });
  it('matches an unprofiled source by payer pattern', () => {
    const c = {
      ...base,
      incomeAccountId: 'other',
      description: 'CEFT SAMPLE EMPLOYER PVT LTD',
      amount: { minor: 1, currency: 'LKR' },
    };
    expect(salaryProfileFor(c, profiles, 'LKR')?.accountId).toBe('salary');
  });
  it('matches an unprofiled source by expected amount within 15%', () => {
    const near = {
      ...base,
      incomeAccountId: 'other',
      description: 'DEPOSIT',
      amount: { minor: 28_750_000, currency: 'LKR' },
    };
    const far = { ...near, amount: { minor: 28_750_001, currency: 'LKR' } };
    expect(salaryProfileFor(near, profiles, 'LKR')?.accountId).toBe('salary');
    expect(salaryProfileFor(far, profiles, 'LKR')).toBeNull();
    expect(
      salaryProfileFor({ ...near, amount: { minor: 21_250_000, currency: 'LKR' } }, profiles, 'LKR')
        ?.accountId,
    ).toBe('salary');
  });
  it('does not compare amounts across currencies', () => {
    const usd = {
      ...base,
      incomeAccountId: 'other',
      description: 'DEPOSIT',
      amount: { minor: 25_000_000, currency: 'USD' },
    };
    expect(salaryProfileFor(usd, profiles, 'LKR')).toBeNull();
  });
  it('prefers the closest expected amount when several salary sources fit', () => {
    const second: SalaryProfile = {
      accountId: 'second',
      isSalary: true,
      payerPattern: null,
      expectedMinor: 27_000_000,
    };
    const c = {
      ...base,
      incomeAccountId: 'other',
      description: 'DEPOSIT',
      amount: { minor: 26_600_000, currency: 'LKR' },
    };
    expect(salaryProfileFor(c, [salary, second], 'LKR')?.accountId).toBe('second');
  });
});
