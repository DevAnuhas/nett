import { describe, expect, it } from 'vitest';
import { computeSafeToSpend } from '@nett/core/planning/index.ts';
import type { CycleSafeToSpend, SafeToSpendInput } from '@nett/core/planning/index.ts';
import { cycleView, noPaydayView } from '../../../src/planning/safe-to-spend.ts';
import type { CycleFacts } from '../../../src/planning/safe-to-spend.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function facts(): CycleFacts {
  return {
    cycle: {
      id: 'cycle-1',
      startsOn: '2026-11-25',
      endsOn: '2026-12-24',
      incomeTransactionId: 'income-1',
      income: LKR(25_000_000),
      savingsMinor: 5_000_000,
      savingsStatus: 'proposed',
      savingsTransactionId: null,
    },
    reservedMinor: 4_000_000,
    spentTodayMinor: 100_000,
  };
}

function compute(over: Partial<SafeToSpendInput> = {}): CycleSafeToSpend {
  const r = computeSafeToSpend({
    today: '2026-12-02',
    cycle: {
      startsOn: '2026-11-25',
      endsOn: '2026-12-24',
      incomeMinor: 25_000_000,
      savingsMinor: 5_000_000,
      reservedMinor: 4_000_000,
    },
    spentBeforeTodayMinor: 2_000_000,
    spentTodayMinor: 100_000,
    spendingMoneyMinor: 50_000_000,
    upcomingBillsMinor: 1_200_000,
    currency: 'LKR',
    hasAccounts: true,
    ...over,
  });
  if (r.state === 'no_payday') throw new Error('expected a cycle result');
  return r;
}

const view = (r: CycleSafeToSpend, spentTodayMinor = 100_000, spendableMinor = 49_900_000) =>
  cycleView(r, { currency: 'LKR', spendableMinor, cycle: { ...facts(), spentTodayMinor } });

describe('noPaydayView', () => {
  it('shows no number before a payday: zero today, no cycle, no bills, the honest line', () => {
    expect(
      noPaydayView({ state: 'no_payday', hasAccounts: true }, { currency: 'LKR', spendableMinor: 7_500_000 }),
    ).toStrictEqual({
      today: LKR(0),
      overBy: null,
      cycle: null,
      provisional: true,
      spendableBalance: LKR(7_500_000),
      explanation:
        'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.',
      state: 'no_payday',
      upcomingBills: LKR(0),
    });
  });

  it('asks for an account only when the person has none', () => {
    const none = noPaydayView(
      { state: 'no_payday', hasAccounts: false },
      { currency: 'LKR', spendableMinor: 0 },
    );
    expect(none.explanation).toBe(
      'Add the account your pay lands in: once Nett sees a payday, it shares that pay, less bills and savings, over the days to the next one.',
    );
  });
});

describe('cycleView', () => {
  it('maps a payday cycle onto the contract, the old fields kept for installed apps', () => {
    expect(view(compute())).toStrictEqual({
      today: LKR(456_500),
      overBy: null,
      cycle: {
        id: 'cycle-1',
        startsOn: '2026-11-25',
        endsOn: '2026-12-24',
        daysLeft: 23,
        income: LKR(25_000_000),
        savings: { proposed: LKR(5_000_000), status: 'proposed' },
        reserved: LKR(4_000_000),
        spentPersonal: LKR(2_100_000),
        spentToday: LKR(100_000),
        remaining: LKR(12_700_000),
      },
      provisional: false,
      spendableBalance: LKR(49_900_000),
      explanation:
        'Rs 5,565 a day until 24 Dec: Rs 128,000.00 left after savings, set-asides and Rs 12,000.00 of bills, over 23 days.',
      state: 'normal',
      upcomingBills: LKR(1_200_000),
    });
  });

  it('carries the figure in whole rupees, already cut down, so every client shows the same number', () => {
    const r = view(compute({ spentTodayMinor: 85_050 }), 85_050);
    expect([r.today, r.cycle?.spentToday]).toStrictEqual([LKR(471_400), LKR(85_050)]);
  });

  it('carries how far today went over', () => {
    const r = view(compute({ spentTodayMinor: 700_000 }), 700_000, 49_300_000);
    expect([r.state, r.today, r.overBy]).toStrictEqual(['over_today', LKR(0), LKR(143_500)]);
  });

  it('keeps a used-up cycle’s shortfall in remaining, never in today', () => {
    const r = view(compute({ spentBeforeTodayMinor: 16_100_000, spentTodayMinor: 0 }), 0, 50_000_000);
    expect([r.state, r.today, r.overBy, r.cycle?.remaining]).toStrictEqual([
      'used_up',
      LKR(0),
      null,
      LKR(-1_300_000),
    ]);
  });
});
