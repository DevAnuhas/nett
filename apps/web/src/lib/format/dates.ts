/**
 * Calendar-date helpers. Contract dates are 'YYYY-MM-DD' strings with no time zone; they are
 * formatted by hand (fixed English month names) so server and browser always agree and no
 * time-zone conversion can shift a date by a day. Instants (ISO with offset) are formatted in
 * the owner's time zone with Intl.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const ISO_DATE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;
const DAY_MS = 86_400_000;

interface CalendarDate {
  year: number;
  month: number; // 1-12
  day: number;
}

function parse(iso: string): CalendarDate | null {
  const groups = ISO_DATE.exec(iso)?.groups;
  if (groups === undefined) return null;
  const year = Number(groups.year);
  const month = Number(groups.month);
  const day = Number(groups.day);
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) return null;
  return { year, month, day };
}

function mustParse(iso: string): CalendarDate {
  const date = parse(iso);
  if (date === null) throw new RangeError(`not a calendar date: ${JSON.stringify(iso)}`);
  return date;
}

function toUtcMs(date: CalendarDate): number {
  return Date.UTC(date.year, date.month - 1, date.day);
}

function fromUtcMs(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function monthName(date: CalendarDate): string {
  return MONTHS[date.month - 1] ?? '';
}

export function isIsoDate(value: string): boolean {
  return parse(value) !== null;
}

export function addDays(iso: string, days: number): string {
  return fromUtcMs(toUtcMs(mustParse(iso)) + days * DAY_MS);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(mustParse(to)) - toUtcMs(mustParse(from))) / DAY_MS);
}

/** '30 Nov' within the current year, '30 Dec 2025' otherwise. */
export function formatShortDate(iso: string, today: string): string {
  const date = mustParse(iso);
  const base = `${date.day} ${monthName(date)}`;
  return date.year === mustParse(today).year ? base : `${base} ${date.year}`;
}

/** Timeline day group heading: 'Today', 'Yesterday', 'Monday 30 Nov'. */
export function dayHeading(iso: string, today: string): string {
  const offset = daysBetween(iso, today);
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Yesterday';
  if (offset === -1) return 'Tomorrow';
  const weekday = WEEKDAYS[new Date(toUtcMs(mustParse(iso))).getUTCDay()] ?? '';
  return `${weekday} ${formatShortDate(iso, today)}`;
}

/** Statement period: '1–30 Nov', '1 Aug – 30 Nov', '1 Dec 2025 – 31 Jan 2026'. */
export function formatPeriod(start: string, end: string, today: string): string {
  const a = mustParse(start);
  const b = mustParse(end);
  const showYear = a.year !== mustParse(today).year || b.year !== a.year;
  if (start === end) return formatShortDate(start, today);
  if (a.year === b.year && a.month === b.month) {
    return `${a.day}–${b.day} ${monthName(b)}${showYear ? ` ${b.year}` : ''}`;
  }
  if (a.year === b.year && !showYear) return `${a.day} ${monthName(a)} – ${b.day} ${monthName(b)}`;
  return `${a.day} ${monthName(a)} ${a.year} – ${b.day} ${monthName(b)} ${b.year}`;
}

/** 'YYYY-MM-DD' of an instant in the given IANA time zone. */
export function todayInZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** '2:34 PM' for an ISO instant, in the owner's time zone. */
export function formatTime(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(
    new Date(instant),
  );
}
