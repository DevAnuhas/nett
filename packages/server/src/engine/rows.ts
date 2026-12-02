/**
 * Converters for values coming back from postgres.js. bigint columns arrive as JS BigInt and date
 * columns as Date (UTC midnight); use-cases work with safe-integer minor units and 'YYYY-MM-DD'.
 */
import type postgres from 'postgres';
import type { Minor } from '@nett/core/types.ts';

function asNumber(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^-?\d+$/u.test(value)) return Number(value);
  throw new TypeError(`not an integer amount: ${String(value)}`);
}

export function toMinor(value: unknown): Minor {
  const n = asNumber(value);
  if (!Number.isSafeInteger(n)) throw new RangeError(`amount is not a safe integer: ${String(value)}`);
  return n;
}

export function toMinorOrNull(value: unknown): Minor | null {
  return value === null || value === undefined ? null : toMinor(value);
}

/** 'YYYY-MM-DD' from a date column (Date at UTC midnight) or a string. */
export function toDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(value)) return value.slice(0, 10);
  throw new TypeError(`not a date: ${String(value)}`);
}

export function toDateOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : toDate(value);
}

/** ISO 8601 instant from a timestamptz column. */
export function toInstant(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return new Date(value).toISOString();
  throw new TypeError(`not an instant: ${String(value)}`);
}

export function toInstantOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : toInstant(value);
}

/** A JSON value for a jsonb parameter: validated, with undefined properties dropped. */
export function jsonValue(value: unknown): postgres.JSONValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('JSON numbers must be finite');
    return value;
  }
  if (Array.isArray(value)) return value.map((v: unknown) => jsonValue(v));
  if (typeof value === 'object') {
    const out: Record<string, postgres.JSONValue> = {};
    for (const [key, v] of Object.entries(value)) {
      if (v !== undefined) out[key] = jsonValue(v);
    }
    return out;
  }
  throw new TypeError(`not a JSON value: ${typeof value}`);
}

/** Ids from input are checked before they reach SQL: a malformed id is simply not found. */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
}
