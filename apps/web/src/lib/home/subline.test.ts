import { describe, expect, it } from 'vitest';
import type { AccountSummary, SafeToSpend } from '@nett/server/contracts.ts';
import { hasAddedAccounts, heroAmountSize, heroSubline, keepAmountsWhole, safeToSpendCard } from './subline';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

const EXPLAIN =
  'Rs 6,086 a day until 26 Dec: Rs 146,092.80 left after savings, set-asides and Rs 12,000.00 of bills, over 24 days.';

function cycle(over: Partial<NonNullable<SafeToSpend['cycle']>> = {}): NonNullable<SafeToSpend['cycle']> {
  return {
    id: '0b3f1c2e-0004-4000-8000-000000000001',
    startsOn: '2026-11-27',
    endsOn: '2026-12-26',
    daysLeft: 24,
    income: LKR(25_000_000),
    savings: null,
    reserved: LKR(4_500_000),
    spentPersonal: LKR(3_875_701),
    spentToday: LKR(0),
    remaining: LKR(14_649_299),
    ...over,
  };
}

function safe(over: Partial<SafeToSpend> = {}): SafeToSpend {
  return {
    today: LKR(608_600),
    overBy: null,
    cycle: cycle(),
    provisional: false,
    spendableBalance: LKR(14_528_050),
    explanation: EXPLAIN,
    state: 'normal',
    upcomingBills: LKR(1_200_000),
    ...over,
  };
}

const NO_PAYDAY =
  'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.';

describe('heroSubline', () => {
  it('says what is left, in whole rupees, and how long it has to last; the explanation on request', () => {
    expect(heroSubline(cycle(), EXPLAIN, '2026-12-03')).toStrictEqual({
      facts: 'Rs 146,493 left · 24 days to 26 Dec',
      detail: EXPLAIN,
    });
  });

  it('says "1 day" on the last day of the cycle', () => {
    expect(heroSubline(cycle({ daysLeft: 1, remaining: LKR(612_345) }), EXPLAIN, '2026-12-26').facts).toBe(
      'Rs 6,123 left · 1 day, ends today',
    );
  });

  it('says Rs 0 left when nothing is left, even when the cycle is overspent', () => {
    expect(heroSubline(cycle({ remaining: LKR(0) }), EXPLAIN, '2026-12-03').facts).toBe(
      'Rs 0 left · 24 days to 26 Dec',
    );
    expect(heroSubline(cycle({ remaining: LKR(-250_000) }), EXPLAIN, '2026-12-03').facts).toBe(
      'Rs 0 left · 24 days to 26 Dec',
    );
  });

  it('says payday is late once the cycle has ended without new income', () => {
    expect(heroSubline(cycle({ daysLeft: 1 }), EXPLAIN, '2026-12-28').facts).toBe(
      'Rs 146,493 left · payday is late',
    );
  });

  it('shows the year when the cycle ends in another year', () => {
    expect(heroSubline(cycle({ endsOn: '2027-01-05', daysLeft: 9 }), EXPLAIN, '2026-12-28').facts).toBe(
      'Rs 146,493 left · 9 days to 5 Jan 2027',
    );
  });
});

describe('safeToSpendCard', () => {
  it('shows the figure, what went over and the facts once a payday is seen', () => {
    expect(safeToSpendCard(safe({ overBy: LKR(91_400) }), '2026-12-03')).toStrictEqual({
      kind: 'figure',
      today: LKR(608_600),
      overBy: LKR(91_400),
      subline: { facts: 'Rs\u00A0146,493 left · 24 days to 26 Dec', detail: keepAmountsWhole(EXPLAIN) },
    });
  });

  it('shows no figure before the first payday, only the honest line', () => {
    const before = safe({
      today: LKR(0),
      cycle: null,
      provisional: true,
      explanation: NO_PAYDAY,
      state: 'no_payday',
      upcomingBills: LKR(0),
    });
    expect(safeToSpendCard(before, '2026-12-03')).toStrictEqual({ kind: 'no_payday', line: NO_PAYDAY });
  });

  it('never lets a line break between a currency and its amount, in the facts or the explanation', () => {
    expect(safeToSpendCard(safe(), '2026-12-03')).toMatchObject({
      kind: 'figure',
      subline: {
        facts: 'Rs\u00A0146,493 left · 24 days to 26 Dec',
        detail:
          'Rs\u00A06,086 a day until 26 Dec: Rs\u00A0146,092.80 left after savings, set-asides and Rs\u00A012,000.00 of bills, over 24 days.',
      },
    });
  });

  it('never shows a figure without a cycle to stand on', () => {
    expect(safeToSpendCard(safe({ cycle: null }), '2026-12-03').kind).toBe('no_payday');
  });
});

const place = (kind: AccountSummary['kind']) => ({ kind });

describe('hasAddedAccounts', () => {
  it('is true once a bank account, card or wallet is added, known from SMS only or not', () => {
    for (const kind of ['bank', 'credit_card', 'wallet'] as const) {
      expect(hasAddedAccounts([place('cash'), place(kind)])).toBe(true);
    }
  });

  it('is false for a new owner: only the cash wallet every workspace starts with, or investments', () => {
    expect(hasAddedAccounts([])).toBe(false);
    expect(hasAddedAccounts([place('cash'), place('investment')])).toBe(false);
  });
});

describe('keepAmountsWhole', () => {
  it('joins a currency to its figure with a no-break space, signs and codes too', () => {
    expect(keepAmountsWhole('Rs 6,086 a day; −Rs 1,000.00 short; USD 3.50 and JPY 1,200')).toBe(
      'Rs\u00A06,086 a day; −Rs\u00A01,000.00 short; USD\u00A03.50 and JPY\u00A01,200',
    );
  });

  it('leaves words alone, and a line with no amount as it is', () => {
    expect(keepAmountsWhole('until 24 Dec, over 23 days')).toBe('until 24 Dec, over 23 days');
    expect(keepAmountsWhole(NO_PAYDAY)).toBe(NO_PAYDAY);
  });
});

describe('heroAmountSize', () => {
  it('keeps the full hero size up to six digits', () => {
    expect(heroAmountSize(LKR(99_999_900))).toBe('hero');
  });

  it('steps down for seven digits, and again for eight or more, so a phone never cuts the figure', () => {
    expect(heroAmountSize(LKR(123_456_700))).toBe('hero-md');
    expect(heroAmountSize(LKR(1_234_567_800))).toBe('hero-sm');
    expect(heroAmountSize(LKR(123_456_789_000))).toBe('hero-sm');
  });

  it('counts shown cents as a digit more', () => {
    expect(heroAmountSize(LKR(99_999_989))).toBe('hero-md');
  });
});
