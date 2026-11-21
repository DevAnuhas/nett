import { describe, expect, it } from 'vitest';
import { assert, integer, property } from 'fast-check';
import {
  addDays,
  addMonths,
  daysBetween,
  daysInMonth,
  fromEpochDay,
  isIsoDate,
  localDate,
  monthStart,
  PlanningError,
  toEpochDay,
} from '../../src/planning/index.ts';

describe('isIsoDate', () => {
  it.each(['2026-12-02', '2024-02-29', '2000-02-29', '1999-12-31'])('accepts %s', (s) => {
    expect(isIsoDate(s)).toBe(true);
  });
  it.each([
    '2026-02-29',
    '1900-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-04-31',
    '2026-1-01',
    '',
    '2026-12-02T00:00',
  ])('rejects %j', (s) => {
    expect(isIsoDate(s)).toBe(false);
  });
});

describe('epoch days', () => {
  it('round-trips every day in a 1000-year span', () => {
    assert(
      property(integer({ min: -200_000, max: 200_000 }), (day) => toEpochDay(fromEpochDay(day)) === day),
    );
  });
  it('maps 1970-01-01 to 0', () => {
    expect(toEpochDay('1970-01-01')).toBe(0);
  });
  it('handles years below 100 literally', () => {
    expect(fromEpochDay(toEpochDay('0050-03-01'))).toBe('0050-03-01');
    expect(daysBetween('0050-01-01', '0051-01-01')).toBe(365);
  });
  it('throws a PlanningError on a bad date', () => {
    expect(() => toEpochDay('2026-02-30')).toThrow(PlanningError);
  });
});

describe('addDays / daysBetween', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('daysBetween is the inverse of addDays', () => {
    assert(
      property(integer({ min: -5000, max: 5000 }), integer({ min: -2000, max: 2000 }), (base, n) => {
        const from = fromEpochDay(20_000 + base);
        return daysBetween(from, addDays(from, n)) === n;
      }),
    );
  });
});

describe('daysInMonth', () => {
  it.each([
    [2026, 1, 31],
    [2026, 2, 28],
    [2024, 2, 29],
    [1900, 2, 28],
    [2000, 2, 29],
    [2026, 4, 30],
    [2026, 12, 31],
  ])('%d-%d has %d days', (y, m, d) => {
    expect(daysInMonth(y, m)).toBe(d);
  });
});

describe('addMonths', () => {
  it('keeps the day when the target month has it', () => {
    expect(addMonths('2026-11-25', 1)).toBe('2026-12-25');
    expect(addMonths('2026-12-25', 1)).toBe('2027-01-25');
  });
  it('clamps to the end of a short month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-03-31', 1)).toBe('2026-04-30');
  });
  it('goes backwards and across years', () => {
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-11-30', 27)).toBe('2029-02-28');
  });
  it('never moves less than 28 days per month added', () => {
    assert(
      property(integer({ min: 0, max: 30_000 }), integer({ min: 1, max: 120 }), (day, n) => {
        const from = fromEpochDay(day);
        return daysBetween(from, addMonths(from, n)) >= 28 * n;
      }),
    );
  });
});

describe('monthStart', () => {
  it('returns the first of the month', () => {
    expect(monthStart('2026-12-02')).toBe('2026-12-01');
  });
});

describe('localDate', () => {
  it('uses the owner time zone, not UTC', () => {
    expect(localDate(new Date('2026-12-01T20:00:00Z'), 'Asia/Colombo')).toBe('2026-12-02');
    expect(localDate(new Date('2026-12-01T18:00:00Z'), 'Asia/Colombo')).toBe('2026-12-01');
  });
  it('falls back to Asia/Colombo for an unknown zone', () => {
    expect(localDate(new Date('2026-12-01T20:00:00Z'), 'Not/AZone')).toBe('2026-12-02');
  });
});
