/**
 * Date and time helpers for parsers. Pure and runtime-agnostic: time-zone maths uses
 * Intl.DateTimeFormat (full ICU data in Node and Deno), never a library or the host zone.
 */

export interface LocalDateTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

/** Owner time zone when none (or an invalid one) is given. ARCHITECTURE.md §4. */
export const DEFAULT_TIME_ZONE = 'Asia/Colombo';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (timeZone.trim() === '') return false;
  try {
    formatterFor(timeZone);
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

/** The given zone when valid, else DEFAULT_TIME_ZONE. */
export function resolveTimeZone(timeZone: string | null | undefined): string {
  return typeof timeZone === 'string' && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
}

function pad(n: number, width = 2): string {
  return String(Math.abs(n)).padStart(width, '0');
}

export function isoDate(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** True when the day exists in the proleptic Gregorian calendar (and year is 1900-2199). */
export function isValidDate(year: number, month: number, day: number): boolean {
  if (![year, month, day].every((n) => Number.isInteger(n))) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1) return false;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= last;
}

export function isValidTime(hour: number, minute: number, second: number): boolean {
  return (
    Number.isInteger(hour) &&
    Number.isInteger(minute) &&
    Number.isInteger(second) &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59 &&
    second >= 0 &&
    second <= 59
  );
}

/** 'YYYY-MM-DD' + n days (n may be negative). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) + n * MS_PER_DAY;
  const out = new Date(t);
  return isoDate(out.getUTCFullYear(), out.getUTCMonth() + 1, out.getUTCDate());
}

/** 12-hour clock to 24-hour: 12 AM -> 0, 12 PM -> 12, 1 PM -> 13. Null for hours outside 1-12. */
export function to24Hour(hour12: number, meridiem: 'AM' | 'PM'): number | null {
  if (!Number.isInteger(hour12) || hour12 < 1 || hour12 > 12) return null;
  const base = hour12 === 12 ? 0 : hour12;
  return meridiem === 'PM' ? base + 12 : base;
}

/** Wall-clock time of an instant in a zone. */
export function instantToLocal(epochMs: number, timeZone: string): LocalDateTime {
  const parts = formatterFor(timeZone).formatToParts(new Date(epochMs));
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

function wallMs(t: LocalDateTime): number {
  const d = new Date(0);
  d.setUTCFullYear(t.year, t.month - 1, t.day);
  d.setUTCHours(t.hour, t.minute, t.second, 0);
  return d.getTime();
}

function offsetMs(epochMs: number, timeZone: string): number {
  const whole = epochMs - (((epochMs % 1000) + 1000) % 1000);
  return wallMs(instantToLocal(whole, timeZone)) - whole;
}

function formatOffset(ms: number): string {
  const minutes = Math.round(ms / MS_PER_MINUTE);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * Where the plug-in banks stamp their alerts: an alert's date and time are Sri Lanka's, whatever the
 * person's own zone (D-139, D-140). Learned wordings still read in the person's zone.
 */
export const SRI_LANKA_TIME_ZONE = 'Asia/Colombo';

/**
 * Local wall time in `timeZone` -> ISO 8601 with the zone's offset at that moment,
 * e.g. '2026-11-17T14:34:00+05:30'. Times inside a DST gap resolve to the instant after it.
 */
export function localToIso(local: LocalDateTime, timeZone: string): string {
  const wall = wallMs(local);
  const firstOffset = offsetMs(wall, timeZone);
  let instant = wall - firstOffset;
  const secondOffset = offsetMs(instant, timeZone);
  if (secondOffset !== firstOffset) {
    const corrected = wall - secondOffset;
    // Inside a gap neither reading shows the wall time: the later one is the time after the gap.
    const shown = wallMs(instantToLocal(corrected, timeZone));
    instant = shown === wall ? corrected : Math.max(instant, corrected);
  }
  const offset = offsetMs(instant, timeZone);
  const shown = instantToLocal(instant, timeZone);
  const date = isoDate(shown.year, shown.month, shown.day);
  return `${date}T${pad(shown.hour)}:${pad(shown.minute)}:${pad(shown.second)}${formatOffset(offset)}`;
}

const ISO_INSTANT =
  /^(?<y>\d{4})-(?<mo>\d{2})-(?<d>\d{2})T(?<h>\d{2}):(?<mi>\d{2})(?::(?<s>\d{2})(?:\.(?<frac>\d{1,9}))?)?(?<zone>Z|[+-]\d{2}:?\d{2})$/u;

/** Parses an ISO 8601 instant that carries 'Z' or an offset. Null when invalid. */
export function parseIsoInstant(text: string): number | null {
  const g = ISO_INSTANT.exec(text.trim())?.groups;
  if (!g) return null;
  const { frac, zone } = g;
  const local: LocalDateTime = {
    year: Number(g.y),
    month: Number(g.mo),
    day: Number(g.d),
    hour: Number(g.h),
    minute: Number(g.mi),
    second: Number(g.s ?? '0'),
  };
  if (!isValidDate(local.year, local.month, local.day)) return null;
  if (!isValidTime(local.hour, local.minute, local.second)) return null;
  let offsetMinutes = 0;
  if (zone !== undefined && zone !== 'Z') {
    const digits = zone.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2));
    const om = Number(digits.slice(2, 4));
    if (oh > 14 || om > 59) return null;
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (oh * 60 + om);
  }
  const ms = Number((frac ?? '').padEnd(3, '0').slice(0, 3));
  return wallMs(local) + ms - offsetMinutes * MS_PER_MINUTE;
}

const EXCEL_EPOCH_1900 = Date.UTC(1899, 11, 30);
const EXCEL_EPOCH_1904 = Date.UTC(1904, 0, 1);

/** Excel serial day number (time fraction ignored) -> 'YYYY-MM-DD'; null when not a plausible date. */
export function excelSerialToIsoDate(serial: number, date1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const t = (date1904 ? EXCEL_EPOCH_1904 : EXCEL_EPOCH_1900) + Math.floor(serial) * MS_PER_DAY;
  const d = new Date(t);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return isValidDate(year, month, day) ? isoDate(year, month, day) : null;
}

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAY_MON_YEAR = /^(?<d>\d{1,2})[\s-](?<mon>[a-z]{3})[a-z]*[\s-](?<y>\d{4})$/iu;
const DAY_MONTH_YEAR = /^(?<d>\d{1,2})[/.-](?<m>\d{1,2})[/.-](?<y>\d{4})$/u;
const YEAR_MONTH_DAY = /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/u;

/**
 * Statement date cell -> 'YYYY-MM-DD', or null. Accepts '03 Aug 2026', '1-Nov-2026',
 * '03 August 2026', '02-11-2026' / '02/11/2026' / '02.11.2026' (day first, as Sri Lankan banks
 * print) and ISO '2026-11-02'.
 */
export function parseStatementDate(text: string): string | null {
  const t = text.trim();
  const named = DAY_MON_YEAR.exec(t)?.groups;
  const numeric = DAY_MONTH_YEAR.exec(t)?.groups ?? YEAR_MONTH_DAY.exec(t)?.groups;
  let parts: { year: number; month: number; day: number } | null = null;
  if (named) {
    const month = MONTH_NAMES.indexOf((named.mon ?? '').toUpperCase()) + 1;
    parts = { year: Number(named.y), month, day: Number(named.d) };
  } else if (numeric) {
    parts = { year: Number(numeric.y), month: Number(numeric.m), day: Number(numeric.d) };
  }
  if (!parts || !isValidDate(parts.year, parts.month, parts.day)) return null;
  return isoDate(parts.year, parts.month, parts.day);
}
