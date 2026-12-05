import { describe, expect, it } from 'vitest';
import { assert, integer, property } from 'fast-check';
import {
  addDays,
  dateInZone,
  daysBetween,
  formatShortDate,
  ISO_DATE_FORMAT,
  isIsoDate,
  isoWeekKey,
  withinDays,
} from '../../src/ledger/dates.ts';

describe('dates', () => {
  it.each([
    ['2026-11-03', true],
    ['2026-02-29', false],
    ['2028-02-29', true],
    ['2026-13-01', false],
    ['26-11-03', false],
    ['2026-11-3', false],
  ])('validates %s as YYYY-MM-DD: %s', (value, ok) => {
    expect(isIsoDate(value)).toBe(ok);
  });

  it.each([
    ['2026-12-01', true],
    ['2026-02-30', true], // the shape only: isIsoDate refuses a day that does not exist
    ['2026-12-1', false],
    ['26-12-01', false],
    ['2026-12-01T00:00', false],
    [' 2026-12-01', false],
    ['2026-12-01\n', false],
    ['2026/12/01', false],
    ['', false],
  ])('reads %j as the YYYY-MM-DD shape: %s', (value, ok) => {
    expect(ISO_DATE_FORMAT.test(value)).toBe(ok);
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-11-03', 0)).toBe('2026-11-03');
  });

  it('rejects invalid dates', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
    expect(() => daysBetween('nope', '2026-01-01')).toThrow(RangeError);
  });

  it('counts days between dates (b - a)', () => {
    expect(daysBetween('2026-11-01', '2026-11-30')).toBe(29);
    expect(daysBetween('2026-11-30', '2026-11-01')).toBe(-29);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('addDays and daysBetween are inverse', () => {
    assert(
      property(
        integer({ min: -2000, max: 2000 }),
        (n) => daysBetween('2026-06-15', addDays('2026-06-15', n)) === n,
      ),
    );
  });

  it('checks inclusive windows', () => {
    expect(withinDays('2026-11-03', '2026-11-02', -1, 6)).toBe(true);
    expect(withinDays('2026-11-03', '2026-11-09', -1, 6)).toBe(true);
    expect(withinDays('2026-11-03', '2026-11-10', -1, 6)).toBe(false);
    expect(withinDays('2026-11-03', '2026-11-01', -1, 6)).toBe(false);
  });

  it('converts an instant to a local date in a time zone', () => {
    expect(dateInZone('2026-11-30T20:00:00Z', 'Asia/Colombo')).toBe('2026-12-01');
    expect(dateInZone('2026-11-30T18:00:00Z', 'Asia/Colombo')).toBe('2026-11-30');
    expect(dateInZone(new Date('2026-11-17T14:36:02+05:30'), 'Asia/Colombo')).toBe('2026-11-17');
    expect(dateInZone('2026-11-17T01:00:00Z', 'America/New_York')).toBe('2026-11-16');
  });

  it('formats short dates for prompts', () => {
    expect(formatShortDate('2026-11-03')).toBe('3 Nov');
    expect(formatShortDate('2026-01-31')).toBe('31 Jan');
    expect(formatShortDate('2026-12-25', { withYear: true })).toBe('25 Dec 2026');
  });

  it.each([
    ['2026-11-30', '2026-W49'],
    ['2026-12-06', '2026-W49'],
    ['2026-12-07', '2026-W50'],
    ['2027-01-01', '2026-W53'],
    ['2024-12-30', '2025-W01'],
    ['2021-01-03', '2020-W53'],
  ])('puts %s in ISO week %s', (date, week) => {
    expect(isoWeekKey(date)).toBe(week);
  });
});
