import { describe, expect, it } from 'vitest';
import { assert, integer, property } from 'fast-check';
import {
  averageSavingRate,
  daysBetween,
  explainGoal,
  goalOnTrack,
  goalProgressBps,
  goalTarget,
  PlanningError,
  projectedDate,
} from '../../src/planning/index.ts';

function project(targetMinor: number, savedMinor: number, monthlyRateMinor: number): string | null {
  return projectedDate({ today: '2026-12-02', targetMinor, savedMinor, monthlyRateMinor });
}

/** a ≤ b, where null means "beyond the horizon" (later than every date). */
function notLater(a: string | null, b: string | null): boolean {
  if (b === null) return true;
  return a !== null && daysBetween(a, b) >= 0;
}

describe('goalTarget', () => {
  it('uses the fixed target', () => {
    expect(goalTarget({ targetMode: 'fixed', targetMinor: 500_000_000, depositBps: null })).toStrictEqual({
      fullPriceMinor: 500_000_000,
      targetMinor: 500_000_000,
    });
  });
  it('moves with the unit price: price x quantity / 1000', () => {
    // 10 perches at Rs 1,500,000.00
    expect(
      goalTarget({
        targetMode: 'per_unit',
        unitPriceMinor: 150_000_000,
        quantityMilli: 10_000,
        depositBps: null,
      }),
    ).toStrictEqual({ fullPriceMinor: 1_500_000_000, targetMinor: 1_500_000_000 });
  });
  it('rounds a fractional quantity half-even', () => {
    // Rs 0.05 x 0.5 = 2.5 cents -> 2 (half-even); Rs 0.07 x 0.5 = 3.5 -> 4
    expect(
      goalTarget({ targetMode: 'per_unit', unitPriceMinor: 5, quantityMilli: 500, depositBps: null })
        .targetMinor,
    ).toBe(2);
    expect(
      goalTarget({ targetMode: 'per_unit', unitPriceMinor: 7, quantityMilli: 500, depositBps: null })
        .targetMinor,
    ).toBe(4);
  });
  it('saves only the deposit share when one is set', () => {
    expect(
      goalTarget({
        targetMode: 'per_unit',
        unitPriceMinor: 150_000_000,
        quantityMilli: 10_000,
        depositBps: 2000,
      }),
    ).toStrictEqual({ fullPriceMinor: 1_500_000_000, targetMinor: 300_000_000 });
  });
  it('rejects a goal missing its target fields', () => {
    expect(() => goalTarget({ targetMode: 'fixed', depositBps: null })).toThrow(PlanningError);
    expect(() => goalTarget({ targetMode: 'per_unit', unitPriceMinor: 10, depositBps: null })).toThrow(
      PlanningError,
    );
  });
});

describe('averageSavingRate', () => {
  it('averages up to the last three complete cycles, toward zero', () => {
    expect(averageSavingRate([4_000_000, 5_000_000, 6_000_001])).toBe(5_000_000);
    expect(averageSavingRate([4_000_000])).toBe(4_000_000);
    expect(averageSavingRate([-100, 0])).toBe(-50);
  });
  it('is null with no history (the caller falls back to the plan)', () => {
    expect(averageSavingRate([])).toBeNull();
  });
  it('rejects more than three cycles (the caller picks them)', () => {
    expect(() => averageSavingRate([1, 2, 3, 4])).toThrow(PlanningError);
  });
});

describe('projectedDate', () => {
  it('is today + ceil(remaining / rate) months', () => {
    // 1,000,000 left at 300,000 a month -> 4 months
    expect(
      projectedDate({
        today: '2026-12-02',
        targetMinor: 1_500_000,
        savedMinor: 500_000,
        monthlyRateMinor: 300_000,
      }),
    ).toBe('2027-04-02');
  });
  it('is today once the target is reached', () => {
    expect(
      projectedDate({ today: '2026-12-02', targetMinor: 100, savedMinor: 100, monthlyRateMinor: 0 }),
    ).toBe('2026-12-02');
  });
  it('is null when nothing is being saved', () => {
    expect(
      projectedDate({ today: '2026-12-02', targetMinor: 100, savedMinor: 0, monthlyRateMinor: 0 }),
    ).toBeNull();
    expect(
      projectedDate({ today: '2026-12-02', targetMinor: 100, savedMinor: 0, monthlyRateMinor: -5 }),
    ).toBeNull();
  });
  it('is null beyond 100 years', () => {
    expect(
      projectedDate({ today: '2026-12-02', targetMinor: 1201, savedMinor: 0, monthlyRateMinor: 1 }),
    ).toBeNull();
    expect(
      projectedDate({ today: '2026-12-02', targetMinor: 1200, savedMinor: 0, monthlyRateMinor: 1 }),
    ).toBe('2126-12-02');
  });
  it('clamps to month ends', () => {
    expect(projectedDate({ today: '2026-01-31', targetMinor: 2, savedMinor: 0, monthlyRateMinor: 2 })).toBe(
      '2026-02-28',
    );
  });
  it('is monotonic: a higher rate never gives a later date', () => {
    assert(
      property(
        integer({ min: 1, max: 1e10 }),
        integer({ min: 0, max: 1e10 }),
        integer({ min: 1, max: 1e9 }),
        integer({ min: 1, max: 1e9 }),
        (target, saved, r1, r2) =>
          notLater(project(target, saved, Math.max(r1, r2)), project(target, saved, Math.min(r1, r2))),
      ),
    );
  });
  it('is monotonic in the target: a higher unit price never gives an earlier date', () => {
    assert(
      property(
        integer({ min: 0, max: 1e10 }),
        integer({ min: 0, max: 1e10 }),
        integer({ min: 1, max: 1e9 }),
        (a, b, rate) => notLater(project(Math.min(a, b), 0, rate), project(Math.max(a, b), 0, rate)),
      ),
    );
  });
});

describe('goalProgressBps', () => {
  it.each([
    [0, 100, 0],
    [50, 100, 5000],
    [1, 3, 3333],
    [150, 100, 10_000],
    [-10, 100, 0],
    [0, 0, 10_000],
  ])('saved %d of %d -> %d', (saved, target, bps) => {
    expect(goalProgressBps(saved, target)).toBe(bps);
  });
});

describe('goalOnTrack', () => {
  it('is null without a target date', () => {
    expect(goalOnTrack({ projectedDate: '2027-01-01', targetDate: null, reached: false })).toBeNull();
  });
  it('compares the projection with the target date', () => {
    expect(goalOnTrack({ projectedDate: '2027-01-01', targetDate: '2027-01-01', reached: false })).toBe(true);
    expect(goalOnTrack({ projectedDate: '2027-01-02', targetDate: '2027-01-01', reached: false })).toBe(
      false,
    );
    expect(goalOnTrack({ projectedDate: null, targetDate: '2027-01-01', reached: false })).toBe(false);
    expect(goalOnTrack({ projectedDate: null, targetDate: '2027-01-01', reached: true })).toBe(true);
  });
});

describe('explainGoal', () => {
  it('says the monthly rate and the month it is reached', () => {
    expect(
      explainGoal({
        currency: 'LKR',
        monthlyRateMinor: 4_500_000,
        projectedDate: '2028-08-02',
        reached: false,
        fromPlan: false,
      }),
    ).toBe('At Rs 45,000.00 a month you reach it in Aug 2028.');
  });
  it('says when the rate comes from the plan rather than history', () => {
    expect(
      explainGoal({
        currency: 'LKR',
        monthlyRateMinor: 4_500_000,
        projectedDate: '2028-08-02',
        reached: false,
        fromPlan: true,
      }),
    ).toBe('At your planned Rs 45,000.00 a month you reach it in Aug 2028.');
  });
  it('says when nothing is being saved', () => {
    expect(
      explainGoal({
        currency: 'LKR',
        monthlyRateMinor: 0,
        projectedDate: null,
        reached: false,
        fromPlan: false,
      }),
    ).toBe('Nothing is going toward it yet, so there is no date. Set a savings plan to get one.');
  });
  it('says when the date is beyond any horizon', () => {
    expect(
      explainGoal({
        currency: 'LKR',
        monthlyRateMinor: 100,
        projectedDate: null,
        reached: false,
        fromPlan: false,
      }),
    ).toBe('At Rs 1.00 a month it would take more than 100 years.');
  });
  it('says when money is flowing out', () => {
    expect(
      explainGoal({
        currency: 'LKR',
        monthlyRateMinor: -100_000,
        projectedDate: null,
        reached: false,
        fromPlan: false,
      }),
    ).toBe('Its savings shrank by Rs 1,000.00 a month lately, so there is no date.');
  });
  it('says when it is reached', () => {
    expect(
      explainGoal({
        currency: 'LKR',
        monthlyRateMinor: 0,
        projectedDate: '2026-12-02',
        reached: true,
        fromPlan: false,
      }),
    ).toBe('You have saved enough for it.');
  });
});
