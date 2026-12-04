import { describe, expect, it } from 'vitest';
import {
  addMonths,
  calendarMove,
  clampDate,
  dayLabel,
  monthGrid,
  monthTitle,
  WEEKDAYS_SHORT,
} from './calendar';

describe('monthGrid', () => {
  it('lays a month out in six Monday-first weeks, marking the days of other months', () => {
    const weeks = monthGrid('2026-12');
    expect(weeks.map((w) => w.length)).toStrictEqual([7, 7, 7, 7, 7, 7]);
    // 1 Dec 2026 is a Tuesday: the grid starts on Monday 30 Nov.
    expect(weeks[0]?.[0]).toStrictEqual({ iso: '2026-11-30', inMonth: false });
    expect(weeks[0]?.[1]).toStrictEqual({ iso: '2026-12-01', inMonth: true });
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
    expect(weeks[5]?.[6]).toStrictEqual({ iso: '2027-01-10', inMonth: false });
  });

  it('handles a month that starts on a Monday, and February in a leap year', () => {
    expect(monthGrid('2027-02')[0]?.[0]).toStrictEqual({ iso: '2027-02-01', inMonth: true });
    expect(
      monthGrid('2028-02')
        .flat()
        .filter((d) => d.inMonth),
    ).toHaveLength(29);
  });
});

describe('addMonths', () => {
  it('keeps the day, or the month’s last day when it is shorter', () => {
    expect(addMonths('2026-12-03', 1)).toBe('2027-01-03');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-03-31', -1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', -12)).toBe('2025-12-15');
  });
});

describe('calendarMove (keys in the date grid)', () => {
  it('moves by day, week, month and to the week’s ends', () => {
    const from = '2026-12-03'; // a Thursday
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'];
    expect(keys.map((key) => calendarMove(from, key))).toStrictEqual([
      '2026-12-04',
      '2026-12-02',
      '2026-12-10',
      '2026-11-26',
      '2026-11-30',
      '2026-12-06',
      '2027-01-03',
      '2026-11-03',
    ]);
  });

  it('leaves every other key alone', () => {
    expect(calendarMove('2026-12-03', 'Enter')).toBeNull();
    expect(calendarMove('2026-12-03', 'a')).toBeNull();
  });
});

describe('clampDate', () => {
  it('keeps a date within its bounds, either of which may be open', () => {
    expect(clampDate('2026-12-03', '2026-12-05', null)).toBe('2026-12-05');
    expect(clampDate('2026-12-03', null, '2026-12-01')).toBe('2026-12-01');
    expect(clampDate('2026-12-03', null, null)).toBe('2026-12-03');
  });
});

describe('labels', () => {
  it('names a month, a day in full, and the weekday columns', () => {
    expect(monthTitle('2026-12')).toBe('December 2026');
    expect(dayLabel('2026-12-03')).toBe('Thursday 3 December 2026');
    expect(WEEKDAYS_SHORT.map((w) => w.short)).toStrictEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  });
});
