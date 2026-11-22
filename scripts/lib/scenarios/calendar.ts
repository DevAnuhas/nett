/**
 * Where a story sits in time. Stories are written on fixed dates (the committed fixtures); a
 * calendar shifts every one of them by the same number of days, so a story can be replayed ending
 * on any day (the demo ends yesterday) with salary rhythm, statement periods, SMS dates and dates
 * printed inside descriptions all moving together. Offset 0 reproduces the fixtures byte for byte.
 */
import { addDays } from '../../../packages/core/src/parsers/shared/dates.ts';
import type { LocalStamp } from './model.ts';

const DAY_MS = 86_400_000;
const MONTH_TAGS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export interface StoryCalendar {
  /** Days every story date moves by (0 = the fixed fixture dates). */
  readonly offsetDays: number;
  /** A story date ('2026-10-06') on this calendar. */
  d: (storyDate: string) => string;
  /** A story date and time on this calendar (times of day never move). */
  at: (storyDate: string, time: string) => LocalStamp;
  /** 'YYYYMM' of a story date on this calendar. */
  yyyymm: (storyDate: string) => string;
  /** 'SEP' style month tag of a story date on this calendar. */
  monthTag: (storyDate: string) => string;
}

function dayNumber(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

/** Whole days from `from` to `to` (calendar dates, no time zone involved). */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function storyCalendar(offsetDays: number): StoryCalendar {
  if (!Number.isSafeInteger(offsetDays)) throw new RangeError(`offset must be whole days: ${offsetDays}`);
  const d = (storyDate: string): string => (offsetDays === 0 ? storyDate : addDays(storyDate, offsetDays));
  return {
    offsetDays,
    d,
    at: (storyDate, time) => ({ date: d(storyDate), time }),
    yyyymm: (storyDate) => d(storyDate).slice(0, 7).replace('-', ''),
    monthTag: (storyDate) => MONTH_TAGS[Number(d(storyDate).slice(5, 7)) - 1] ?? 'XXX',
  };
}

/** The fixed dates the stories were written on. */
export const FIXED_CALENDAR = storyCalendar(0);

/** The calendar on which a story whose last day is `storyLastDay` ends on `lastDay` instead. */
export function calendarEndingOn(storyLastDay: string, lastDay: string): StoryCalendar {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(lastDay) || Number.isNaN(Date.parse(`${lastDay}T00:00:00Z`))) {
    throw new RangeError(`not a date: ${lastDay}`);
  }
  return storyCalendar(daysBetween(storyLastDay, lastDay));
}
