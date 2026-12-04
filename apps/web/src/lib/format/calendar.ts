/**
 * Calendar maths for the date picker (UI run 6). Dates are 'YYYY-MM-DD' strings, months
 * 'YYYY-MM', computed in UTC so no time zone can shift a day. Weeks start on Monday. Pure.
 */
import { addDays } from './dates';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** The grid's columns, Monday first: a short heading and the full name for screen readers. */
export const WEEKDAYS_SHORT: readonly { short: string; full: string }[] = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
  short: (DAY_NAMES[d] ?? '').slice(0, 2),
  full: DAY_NAMES[d] ?? '',
}));

export interface CalendarDay {
  iso: string;
  /** False for the leading and trailing days of the neighbouring months. */
  inMonth: boolean;
}

function parts(iso: string): { year: number; month: number; day: number } {
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) };
}

function utc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function isoOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Monday = 0 … Sunday = 6. */
function mondayIndex(iso: string): number {
  const { year, month, day } = parts(iso);
  return (utc(year, month, day).getUTCDay() + 6) % 7;
}

/** The month a date is in, 'YYYY-MM'. */
export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

/** Six Monday-first weeks covering the month, so the grid never changes height between months. */
export function monthGrid(month: string): CalendarDay[][] {
  const first = `${month}-01`;
  const start = addDays(first, -mondayIndex(first));
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (__, day) => {
      const iso = addDays(start, week * 7 + day);
      return { iso, inMonth: monthOf(iso) === month };
    }),
  );
}

/** The same day `months` away, or that month's last day when it is shorter. */
export function addMonths(iso: string, months: number): string {
  const { year, month, day } = parts(iso);
  const target = utc(year, month + months, 1);
  const lastDay = utc(target.getUTCFullYear(), target.getUTCMonth() + 2, 0).getUTCDate();
  return isoOf(utc(target.getUTCFullYear(), target.getUTCMonth() + 1, Math.min(day, lastDay)));
}

const DAY_STEP: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** Where a key moves the focused day (the ARIA date-grid keys), or null for any other key. */
export function calendarMove(iso: string, key: string): string | null {
  if (Object.hasOwn(DAY_STEP, key)) return addDays(iso, DAY_STEP[key] ?? 0);
  if (key === 'Home') return addDays(iso, -mondayIndex(iso));
  if (key === 'End') return addDays(iso, 6 - mondayIndex(iso));
  if (key === 'PageUp') return addMonths(iso, -1);
  if (key === 'PageDown') return addMonths(iso, 1);
  return null;
}

/** The date within [min, max]; either bound may be open (null). */
export function clampDate(iso: string, min: string | null, max: string | null): string {
  if (min !== null && iso < min) return min;
  if (max !== null && iso > max) return max;
  return iso;
}

/** 'December 2026'. */
export function monthTitle(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? ''} ${month.slice(0, 4)}`;
}

/** 'Thursday 3 December 2026': each day button's name. */
export function dayLabel(iso: string): string {
  const { year, month, day } = parts(iso);
  const weekday = DAY_NAMES[utc(year, month, day).getUTCDay()] ?? '';
  return `${weekday} ${day} ${MONTH_NAMES[month - 1] ?? ''} ${year}`;
}
