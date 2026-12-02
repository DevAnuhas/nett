import { describe, expect, it } from 'vitest';
import { assert, integer, property } from 'fast-check';
import {
  addDays,
  dayHeading,
  daysBetween,
  formatPeriod,
  formatShortDate,
  formatTime,
  isIsoDate,
  todayInZone,
} from './dates.ts';

describe('isIsoDate', () => {
  it.each(['2026-12-02', '2024-02-29', '2026-01-31'])('accepts %s', (s) => {
    expect(isIsoDate(s)).toBe(true);
  });
  it.each(['2026-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '02/12/2026', '', '2026-12-32'])(
    'rejects %j',
    (s) => {
      expect(isIsoDate(s)).toBe(false);
    },
  );
});

describe('formatShortDate', () => {
  it('omits the year inside the current year', () => {
    expect(formatShortDate('2026-11-30', '2026-12-02')).toBe('30 Nov');
  });
  it('shows the year otherwise', () => {
    expect(formatShortDate('2025-12-30', '2026-01-02')).toBe('30 Dec 2025');
  });
  it('throws on a malformed date', () => {
    expect(() => formatShortDate('30/11/2026', '2026-12-02')).toThrow(RangeError);
  });
});

describe('dayHeading', () => {
  it('names today and yesterday', () => {
    expect(dayHeading('2026-12-02', '2026-12-02')).toBe('Today');
    expect(dayHeading('2026-12-01', '2026-12-02')).toBe('Yesterday');
  });
  it('uses weekday + date for older days', () => {
    expect(dayHeading('2026-11-30', '2026-12-02')).toBe('Monday 30 Nov');
  });
  it('crosses year boundaries', () => {
    expect(dayHeading('2025-12-31', '2026-01-01')).toBe('Yesterday');
    expect(dayHeading('2025-12-30', '2026-01-01')).toBe('Tuesday 30 Dec 2025');
  });
  it('labels future dates plainly', () => {
    expect(dayHeading('2026-12-03', '2026-12-02')).toBe('Tomorrow');
  });
});

describe('addDays / daysBetween', () => {
  it('handles month and leap boundaries', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-11-01', '2026-12-01')).toBe(30);
  });
  it('round-trips', () => {
    assert(
      property(integer({ min: -4000, max: 4000 }), (n) => {
        expect(daysBetween('2026-12-02', addDays('2026-12-02', n))).toBe(n);
      }),
    );
  });
});

describe('formatPeriod', () => {
  it('collapses a single month', () => {
    expect(formatPeriod('2026-11-01', '2026-11-30', '2026-12-02')).toBe('1–30 Nov');
  });
  it('spans months in the same year', () => {
    expect(formatPeriod('2026-08-01', '2026-11-30', '2026-12-02')).toBe('1 Aug – 30 Nov');
  });
  it('spans years', () => {
    expect(formatPeriod('2025-12-01', '2026-01-31', '2026-12-02')).toBe('1 Dec 2025 – 31 Jan 2026');
  });
  it('shows the year for a past single month', () => {
    expect(formatPeriod('2025-11-01', '2025-11-30', '2026-12-02')).toBe('1–30 Nov 2025');
  });
  it('handles a single day', () => {
    expect(formatPeriod('2026-11-30', '2026-11-30', '2026-12-02')).toBe('30 Nov');
  });
});

describe('todayInZone', () => {
  it('uses the owner time zone, not UTC', () => {
    // 20:00 UTC on 1 Dec is already 2 Dec 01:30 in Colombo.
    expect(todayInZone(new Date('2026-12-01T20:00:00Z'), 'Asia/Colombo')).toBe('2026-12-02');
    expect(todayInZone(new Date('2026-12-01T20:00:00Z'), 'UTC')).toBe('2026-12-01');
  });
});

describe('formatTime', () => {
  it('formats an instant in the owner time zone', () => {
    expect(formatTime('2026-11-17T09:04:02Z', 'Asia/Colombo')).toBe('2:34 PM');
  });
});
