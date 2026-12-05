import { describe, expect, it } from 'vitest';
import type { SafeToSpend } from '@nett/server/contracts.ts';
import { heroSubline } from './subline';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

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

function safe(
  c: SafeToSpend['cycle'],
  spendable = 14_528_050,
): Pick<SafeToSpend, 'cycle' | 'spendableBalance'> {
  return { cycle: c, spendableBalance: LKR(spendable) };
}

describe('heroSubline', () => {
  it('says what is left, in whole rupees, and how long it has to last', () => {
    expect(heroSubline(safe(cycle()), '2026-12-03')).toStrictEqual({
      facts: 'Rs 146,493 left · 24 days to 26 Dec',
      detail: 'After savings and set-asides.',
    });
  });

  it('says "1 day" on the last day of the cycle', () => {
    expect(heroSubline(safe(cycle({ daysLeft: 1, remaining: LKR(612_345) })), '2026-12-26').facts).toBe(
      'Rs 6,123 left · 1 day, ends today',
    );
  });

  it('says Rs 0 left when nothing is left, even when the cycle is overspent', () => {
    expect(heroSubline(safe(cycle({ remaining: LKR(0) })), '2026-12-03').facts).toBe(
      'Rs 0 left · 24 days to 26 Dec',
    );
    expect(heroSubline(safe(cycle({ remaining: LKR(-250_000) })), '2026-12-03').facts).toBe(
      'Rs 0 left · 24 days to 26 Dec',
    );
  });

  it('says payday is late once the cycle has ended without new income', () => {
    expect(heroSubline(safe(cycle({ daysLeft: 1 })), '2026-12-28')).toStrictEqual({
      facts: 'Rs 146,493 left · payday is late',
      detail: 'Left of the last cycle after savings and set-asides, until money comes in.',
    });
  });

  it('shows the year when the cycle ends in another year', () => {
    expect(heroSubline(safe(cycle({ endsOn: '2027-01-05', daysLeft: 9 })), '2026-12-28').facts).toBe(
      'Rs 146,493 left · 9 days to 5 Jan 2027',
    );
  });

  it('before the first payday, says what there is to spend', () => {
    expect(heroSubline(safe(null), '2026-12-03')).toStrictEqual({
      facts: 'Rs 145,281 to spend · no payday yet',
      detail: 'Shared over 30 days until Nett sees a payday.',
    });
  });
});
