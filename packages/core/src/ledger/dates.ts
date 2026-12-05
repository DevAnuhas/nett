/**
 * Calendar dates as 'YYYY-MM-DD' strings. All arithmetic is done in UTC on whole days, so no
 * time zone or DST can shift a date. Instants are converted to local dates with Intl only.
 */

const DAY_MS = 86_400_000;
const ISO_DATE = /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/u;

/**
 * The shape of a day sent as input, 'YYYY-MM-DD', and nothing else: what the web's actions and the
 * app API's schemas accept before a use-case checks the day is real (isIsoDate) and allowed.
 */
export const ISO_DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/u;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function toUtcMs(date: string): number {
  const groups = ISO_DATE.exec(date)?.groups;
  if (!groups) throw new RangeError(`not a YYYY-MM-DD date: ${date}`);
  const ms = Date.UTC(Number(groups.y), Number(groups.m) - 1, Number(groups.d));
  if (fromUtcMs(ms) !== date) throw new RangeError(`not a calendar date: ${date}`);
  return ms;
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  try {
    toUtcMs(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new RangeError(`days must be an integer: ${days}`);
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

/** True when `date` lies in [anchor + fromDays, anchor + toDays] (inclusive). */
export function withinDays(anchor: string, date: string, fromDays: number, toDays: number): boolean {
  const d = daysBetween(anchor, date);
  return d >= fromDays && d <= toDays;
}

/** Local calendar date of an instant in an IANA time zone. */
export function dateInZone(instant: Date | string, timeZone: string): string {
  const at = typeof instant === 'string' ? new Date(instant) : instant;
  if (Number.isNaN(at.getTime())) throw new RangeError(`not an instant: ${String(instant)}`);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** '3 Nov' (or '3 Nov 2026'): the date style used in question prompts. */
export function formatShortDate(date: string, opts: { withYear?: boolean } = {}): string {
  const ms = toUtcMs(date);
  const d = new Date(ms);
  const label = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()] ?? ''}`;
  return opts.withYear === true ? `${label} ${d.getUTCFullYear()}` : label;
}

/** ISO 8601 week, e.g. '2026-W49'. Weeks start on Monday; week 1 contains the year's first Thursday. */
export function isoWeekKey(date: string): string {
  const ms = toUtcMs(date);
  const weekday = (new Date(ms).getUTCDay() + 6) % 7; // Monday = 0
  const thursday = ms + (3 - weekday) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((thursday - jan1) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Later of two dates. */
export function maxDate(a: string, b: string): string {
  return a >= b ? a : b;
}

/** Earlier of two dates. */
export function minDate(a: string, b: string): string {
  return a <= b ? a : b;
}
