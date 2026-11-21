/**
 * Calendar dates as 'YYYY-MM-DD' strings. Arithmetic runs on epoch days (UTC midnight), so no
 * time zone or daylight-saving rule can shift a date. The only time-zone-aware function is
 * localDate, which turns the request clock into the owner's calendar date.
 */

const DAY_MS = 86_400_000;
const ISO_DATE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;
const FALLBACK_TIME_ZONE = 'Asia/Colombo';

/** Thrown by planning maths on inputs the server should have rejected (a bug, not user error). */
export class PlanningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanningError';
  }
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Days in a month; `month` is 1-12. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function parts(date: string): { year: number; month: number; day: number } | null {
  const g = ISO_DATE.exec(date)?.groups;
  if (!g) return null;
  const year = Number(g.year);
  const month = Number(g.month);
  const day = Number(g.day);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

/** True for a real calendar date written exactly as 'YYYY-MM-DD'. */
export function isIsoDate(date: string): boolean {
  return parts(date) !== null;
}

function mustParse(date: string): { year: number; month: number; day: number } {
  const p = parts(date);
  if (!p) throw new PlanningError(`not a date: ${JSON.stringify(date)}`);
  return p;
}

function iso(year: number, month: number, day: number): string {
  if (year < 0 || year > 9999) throw new PlanningError(`year out of range: ${year}`);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Days since 1970-01-01. */
export function toEpochDay(date: string): number {
  const { year, month, day } = mustParse(date);
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0-99 to 1900-1999.
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return d.getTime() / DAY_MS;
}

export function fromEpochDay(epochDay: number): string {
  if (!Number.isSafeInteger(epochDay)) throw new PlanningError(`not a day number: ${epochDay}`);
  const d = new Date(epochDay * DAY_MS);
  return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: string, days: number): string {
  return fromEpochDay(toEpochDay(date) + days);
}

/** `to - from` in days (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return toEpochDay(to) - toEpochDay(from);
}

/** Adds calendar months, clamping the day to the target month's length (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  if (!Number.isSafeInteger(months)) throw new PlanningError(`not a month count: ${months}`);
  const { year, month, day } = mustParse(date);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  return iso(y, m, Math.min(day, daysInMonth(y, m)));
}

export function monthStart(date: string): string {
  const { year, month } = mustParse(date);
  return iso(year, month, 1);
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit' };
  try {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: FALLBACK_TIME_ZONE });
  }
}

/** The owner's calendar date at `now` (falls back to Asia/Colombo for an unknown zone). */
export function localDate(now: Date, timeZone: string): string {
  const byType = new Map(
    formatterFor(timeZone)
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${byType.get('year')}-${byType.get('month')}-${byType.get('day')}`;
}
