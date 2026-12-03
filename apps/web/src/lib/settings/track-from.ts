/** Track from: the line that says it, and the custom picker's month math (no native date input). Pure. */
import { formatShortDate } from '@/lib/format/dates';

const MONTHS = [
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

function parts(month: string): { year: number; index: number } {
  return { year: Number(month.slice(0, 4)), index: Number(month.slice(5, 7)) - 1 };
}

function isoMonth(year: number, index: number): string {
  const d = new Date(Date.UTC(year, index, 1));
  return d.toISOString().slice(0, 7);
}

/** The month `delta` months from `month` (YYYY-MM). */
export function shiftMonth(month: string, delta: number): string {
  const { year, index } = parts(month);
  return isoMonth(year, index + delta);
}

/** "November 2026". */
export function monthLabel(month: string): string {
  const { year, index } = parts(month);
  return `${MONTHS[index] ?? ''} ${year}`;
}

/** The month's days as YYYY-MM-DD, after blanks (null) back to Monday: the picker's grid. */
export function monthDays(month: string): (string | null)[] {
  const { year, index } = parts(month);
  const first = new Date(Date.UTC(year, index, 1));
  const length = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const blanks = (first.getUTCDay() + 6) % 7;
  return [
    ...Array.from({ length: blanks }, () => null),
    ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ];
}

/**
 * The line above the picker. With a day: the owner's words, "nett starts counting from 1 Nov".
 * Without one (owners from before Track from, the demo) everything counts, and the line says so;
 * that wording is proposed: owner to confirm.
 */
export function trackFromLine(trackFrom: string | null, today: string): string {
  return trackFrom === null
    ? "nett counts everything you've added. Pick a day to start counting from."
    : `nett starts counting from ${formatShortDate(trackFrom, today)}`;
}
