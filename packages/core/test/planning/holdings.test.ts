import { describe, expect, it } from 'vitest';
import { assert, integer, property } from 'fast-check';
import {
  addDays,
  daysToMaturity,
  fdValueMinor,
  isPriceStale,
  mmfValueMinor,
  PRICE_STALE_DAYS,
} from '../../src/planning/index.ts';

const day = (n: number) => addDays('2026-01-01', n);

describe('mmfValueMinor', () => {
  it('is units_micro x price_micro / 1e10 for LKR', () => {
    // 1,234.567890 units x Rs 35.4567 = Rs 43,773.7033... -> 4,377,370
    expect(mmfValueMinor(1_234_567_890, 35_456_700, 'LKR')).toBe(4_377_370);
  });
  it('rounds half to even', () => {
    // 0.5 cent -> 0, 1.5 cents -> 2
    expect(mmfValueMinor(500_000, 10_000, 'LKR')).toBe(0);
    expect(mmfValueMinor(1_500_000, 10_000, 'LKR')).toBe(2);
  });
  it('uses the currency exponent', () => {
    expect(mmfValueMinor(2_000_000, 150_000_000, 'JPY')).toBe(300);
  });
  it('is exact for very large holdings (no float overflow)', () => {
    // 9,000,000 units x Rs 999.999999 = Rs 8,999,999,991.00
    expect(mmfValueMinor(9_000_000_000_000, 999_999_999, 'LKR')).toBe(899_999_999_100);
  });
  it('never decreases when the price rises', () => {
    assert(
      property(
        integer({ min: 0, max: 1e13 }),
        integer({ min: 1, max: 1e9 }),
        integer({ min: 1, max: 1e9 }),
        (u, p1, p2) => mmfValueMinor(u, Math.max(p1, p2), 'LKR') >= mmfValueMinor(u, Math.min(p1, p2), 'LKR'),
      ),
    );
  });
});

describe('fdValueMinor', () => {
  const fd = {
    principalMinor: 50_000_000,
    rateBps: 1150,
    startDate: '2026-01-01',
    maturityDate: '2027-01-01',
  };
  it('accrues simple interest on actual/365', () => {
    // 500,000 x 11.5% x 31/365 = 4,883.56... -> 488,356
    expect(fdValueMinor({ ...fd, onDate: '2026-02-01' })).toBe(50_000_000 + 488_356);
  });
  it('is the principal on the start date and before it', () => {
    expect(fdValueMinor({ ...fd, onDate: '2026-01-01' })).toBe(50_000_000);
    expect(fdValueMinor({ ...fd, onDate: '2025-12-01' })).toBe(50_000_000);
  });
  it('stops accruing at maturity', () => {
    const atMaturity = fdValueMinor({ ...fd, onDate: '2027-01-01' });
    expect(atMaturity).toBe(50_000_000 + 5_750_000);
    expect(fdValueMinor({ ...fd, onDate: '2027-06-01' })).toBe(atMaturity);
  });
  it('rounds half to even', () => {
    const oneDay = {
      rateBps: 100,
      startDate: '2026-01-01',
      maturityDate: '2027-01-01',
      onDate: '2026-01-02',
    };
    // 18,250 x 100 bps x 1 day / (10000 x 365) = 0.5 -> 0
    expect(fdValueMinor({ ...oneDay, principalMinor: 18_250 })).toBe(18_250);
    // 54,750 x 100 x 1 / 3,650,000 = 1.5 -> 2
    expect(fdValueMinor({ ...oneDay, principalMinor: 54_750 })).toBe(54_752);
  });
  it('never decreases as days pass', () => {
    assert(
      property(integer({ min: 0, max: 400 }), integer({ min: 0, max: 400 }), (a, b) => {
        const early = fdValueMinor({ ...fd, onDate: day(Math.min(a, b)) });
        const late = fdValueMinor({ ...fd, onDate: day(Math.max(a, b)) });
        return late >= early;
      }),
    );
  });
});

describe('isPriceStale', () => {
  it('is stale after 7 days and when there is no price', () => {
    expect(PRICE_STALE_DAYS).toBe(7);
    expect(isPriceStale('2026-11-25', '2026-12-02')).toBe(false);
    expect(isPriceStale('2026-11-24', '2026-12-02')).toBe(true);
    expect(isPriceStale(null, '2026-12-02')).toBe(true);
  });
});

describe('daysToMaturity', () => {
  it('counts down and stops at zero', () => {
    expect(daysToMaturity('2026-12-12', '2026-12-02')).toBe(10);
    expect(daysToMaturity('2026-12-02', '2026-12-02')).toBe(0);
    expect(daysToMaturity('2026-11-02', '2026-12-02')).toBe(0);
  });
});
