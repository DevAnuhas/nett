/** Small input guards shared by the platform use-cases. Each throws NettError('invalid_input'). */
import { isIsoDate } from '@nett/core/ledger/dates.ts';
import { NettError } from '../errors.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
// C0/C1 control characters and line/paragraph separators never belong in a one-line label.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/u;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** An id from input. Malformed ids are reported as not found (never a SQL error, never a hint). */
export function requireId(value: unknown, what: string): string {
  if (!isUuid(value)) throw new NettError('not_found', `${what} not found`);
  return value.toLowerCase();
}

/** A trimmed one-line label of 1..max characters. */
export function requireLabel(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string') throw new NettError('invalid_input', `${what} is required`);
  const trimmed = value.trim().replaceAll(/\s+/gu, ' ');
  if (trimmed.length === 0) throw new NettError('invalid_input', `${what} is required`);
  if (trimmed.length > max) throw new NettError('invalid_input', `${what} must be at most ${max} characters`);
  if (CONTROL.test(trimmed)) throw new NettError('invalid_input', `${what} contains control characters`);
  return trimmed;
}

/** An integer in [min, max]. */
export function requireInt(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new NettError('invalid_input', `${what} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

/** An IANA time zone the runtime knows (e.g. 'Asia/Colombo'). */
export function requireTimeZone(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) {
    throw new NettError('invalid_input', 'timeZone must be an IANA time zone like Asia/Colombo');
  }
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    throw new NettError('invalid_input', `unknown time zone: ${value.slice(0, 64)}`);
  }
}

/** ISO 8601 string for a timestamptz column value (postgres.js returns Date). */
export function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function isoRequired(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** A first day nett counts: a real date, today or earlier in the owner's zone. */
export function requireTrackFrom(value: string, today: string): string {
  if (!isIsoDate(value)) {
    throw new NettError('invalid_input', 'pick a date (YYYY-MM-DD) for nett to start counting');
  }
  if (value > today) {
    throw new NettError('invalid_input', 'nett can start counting today or earlier, not later');
  }
  return value;
}
