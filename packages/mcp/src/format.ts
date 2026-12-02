/**
 * Tool output shaping. Every Money value ({ minor, currency }) anywhere in a result gains a
 * `formatted` string (formatMoney: 'Rs 1,250.00', '−$3.50'), so agents can quote amounts exactly
 * without doing minor-unit arithmetic. Pure and runtime-agnostic.
 */
import { formatMoney, isCurrency } from '@nett/core/money.ts';

export interface FormattedMoney {
  minor: number;
  currency: string;
  formatted: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Exactly a Money: two keys (or three, already formatted), safe-integer minor, ISO currency. */
function asMoney(value: Record<string, unknown>): { minor: number; currency: string } | null {
  const keys = Object.keys(value);
  const shaped =
    (keys.length === 2 || (keys.length === 3 && typeof value.formatted === 'string')) &&
    typeof value.minor === 'number' &&
    Number.isSafeInteger(value.minor) &&
    typeof value.currency === 'string' &&
    isCurrency(value.currency);
  return shaped ? { minor: Number(value.minor), currency: String(value.currency) } : null;
}

/**
 * A deep copy of `value` with every Money formatted. Dates become ISO strings; functions,
 * symbols and undefined values are dropped (as JSON would).
 */
export function withFormattedMoney(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => withFormattedMoney(item));
  if (value instanceof Date) return value.toISOString();
  if (!isPlainObject(value)) return value;
  const money = asMoney(value);
  if (money !== null) return { ...money, formatted: formatMoney(money) };
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined || typeof child === 'function' || typeof child === 'symbol') continue;
    out[key] = withFormattedMoney(child);
  }
  return out;
}
