/**
 * Statement date formats a learned template can use (docs/learned-formats.md §3.2). The model never
 * sees a digit, so it cannot choose one: code infers the format from the real file, the one format
 * that reads every date cell in the template's row order. Two that both fit (03/04 read either way)
 * is ambiguous, never a guess. Pure, never throws.
 */
import { excelSerialToIsoDate, isoDate, isValidDate, parseStatementDate } from '../parsers/shared/dates.ts';
import { cellText } from '../parsers/shared/sheet.ts';
import type { Cell } from '../parsers/shared/sheet.ts';

export const DATE_FORMATS = [
  'iso', // 2026-08-03, 2026/08/03
  'dmy', // 03/08/2026, 3-8-2026, 03.08.2026
  'mdy', // 08/03/2026
  'dmy_short', // 03/08/26
  'mdy_short', // 08/03/26
  'd_mon_y', // 03 Aug 2026, 3-AUG-26, 03 August 2026
  'mon_d_y', // Aug 03, 2026, August 3 2026
  'excel', // a numeric cell: Excel's serial day number
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export type RowOrder = 'oldest_first' | 'newest_first';

/** What the person answers when a file's dates read two ways (03/04: day first or month first). */
export type DateOrder = 'day_first' | 'month_first';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** A time after the date ('03/08/2026 14:22', '03 Aug 2026 2:22 PM') is ignored. */
const TRAILING_TIME = /\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?$/iu;
const NUMERIC = /^(?<a>\d{1,4})[/.-](?<b>\d{1,2})[/.-](?<c>\d{1,4})$/u;
const DAY_MON = /^(?<d>\d{1,2})[\s/.-]*(?<mon>[a-z]{3,9})\.?[\s/.,-]*(?<y>\d{2}|\d{4})$/iu;
const MON_DAY = /^(?<mon>[a-z]{3,9})\.?[\s/.-]*(?<d>\d{1,2})(?:st|nd|rd|th)?,?[\s/.-]*(?<y>\d{2}|\d{4})$/iu;

const FULL_MONTHS = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
];

/** 'Aug', 'AUGUST', 'Sept' -> 8, 8, 9; anything else 0. */
function monthOf(name: string): number {
  const upper = name.toUpperCase();
  if (upper === 'SEPT') return 9;
  const short = MONTHS.indexOf(upper);
  return short === -1 ? FULL_MONTHS.indexOf(upper) + 1 : short + 1;
}

/** Two-digit years are this century: '26' is 2026. */
function fullYear(text: string): number {
  const n = Number(text);
  return text.length === 2 ? 2000 + n : n;
}

function iso(year: number, month: number, day: number): string | null {
  return isValidDate(year, month, day) ? isoDate(year, month, day) : null;
}

function numeric(text: string, format: 'iso' | 'dmy' | 'mdy' | 'dmy_short' | 'mdy_short'): string | null {
  const g = NUMERIC.exec(text)?.groups;
  if (!g) return null;
  const { a = '', b = '', c = '' } = g;
  if (format === 'iso') return a.length === 4 ? iso(Number(a), Number(b), Number(c)) : null;
  const short = format === 'dmy_short' || format === 'mdy_short';
  if (a.length > 2 || c.length !== (short ? 2 : 4)) return null;
  const year = fullYear(c);
  return format === 'dmy' || format === 'dmy_short'
    ? iso(year, Number(b), Number(a))
    : iso(year, Number(a), Number(b));
}

/** One cell read with one format: 'YYYY-MM-DD', or null when it does not read. */
export function readDate(cell: Cell | undefined, format: DateFormat, date1904: boolean): string | null {
  if (format === 'excel') return typeof cell === 'number' ? excelSerialToIsoDate(cell, date1904) : null;
  if (typeof cell === 'number') return null;
  const text = cellText(cell).replace(TRAILING_TIME, '');
  if (text === '') return null;
  if (format === 'd_mon_y' || format === 'mon_d_y') {
    const g = (format === 'd_mon_y' ? DAY_MON : MON_DAY).exec(text)?.groups;
    return g ? iso(fullYear(g.y ?? ''), monthOf(g.mon ?? ''), Number(g.d)) : null;
  }
  return numeric(text, format);
}

/**
 * Breaks a tie with other dates the file prints (its period, value dates): the one candidate that
 * reads every one of them. Null when none or several do.
 */
export function onlyFormatReading(
  candidates: readonly DateFormat[],
  texts: readonly Cell[],
  date1904: boolean,
): DateFormat | null {
  if (texts.length === 0) return null;
  const fits = candidates.filter((f) => texts.every((t) => readDate(t, f, date1904) !== null));
  return fits.length === 1 ? (fits[0] ?? null) : null;
}

/** True when the dates run in the given order (equal neighbours allowed). */
export function inOrder(dates: readonly string[], order: RowOrder): boolean {
  return dates.every((d, i) => {
    const prev = dates[i - 1];
    if (prev === undefined) return true;
    return order === 'oldest_first' ? prev <= d : prev >= d;
  });
}

export type DateInference =
  | { ok: true; format: DateFormat }
  | { ok: false; reason: 'ambiguous'; candidates: DateFormat[] }
  | { ok: false; reason: 'no_dates' | 'unreadable' | 'order' };

/**
 * The one format that reads every cell, in the given row order. Formats that read every cell but
 * give the same dates are one answer (a file of 13/08/2026 reads only as dmy anyway). Cells must be
 * the date cells of the rows that carry an amount: each of them must be a date.
 */
export function inferDateFormat(
  cells: readonly Cell[],
  opts: { order: RowOrder; date1904: boolean },
): DateInference {
  if (cells.length === 0) return { ok: false, reason: 'no_dates' };
  const readings = DATE_FORMATS.flatMap((format) => {
    const dates = cells.map((c) => readDate(c, format, opts.date1904));
    return dates.every((d): d is string => d !== null) ? [{ format, dates }] : [];
  });
  if (readings.length === 0) return { ok: false, reason: 'unreadable' };
  const ordered = readings.filter((r) => inOrder(r.dates, opts.order));
  if (ordered.length === 0) return { ok: false, reason: 'order' };
  const [first] = ordered;
  if (first === undefined) return { ok: false, reason: 'order' };
  const same = ordered.every((r) => r.dates.every((d, i) => d === first.dates[i]));
  return same
    ? { ok: true, format: first.format }
    : { ok: false, reason: 'ambiguous', candidates: ordered.map((r) => r.format) };
}

/** What splits a printed period ('01/11/2026 to 30/11/2026'). */
export const PERIOD_SPLIT = /\s+(?:to|until|-|–|—)\s+/iu;

/** A printed period's two dates, in the statement's date format or any the shared parser reads. */
export function readPeriod(
  cell: Cell | undefined,
  format: DateFormat,
  date1904: boolean,
): { start: string; end: string } | null {
  const parts = cellText(cell).split(PERIOD_SPLIT);
  if (parts.length !== 2) return null;
  const read = (t: string): string | null => readDate(t, format, date1904) ?? parseStatementDate(t);
  const start = read(parts[0] ?? '');
  const end = read(parts[1] ?? '');
  return start === null || end === null || end < start ? null : { start, end };
}
