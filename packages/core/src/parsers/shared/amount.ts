/** Amount helpers for parsers: the total (never-throwing) face of money.ts. */
import { MoneyError, isCurrency, parseAmount } from '../../money.ts';
import type { Currency, Minor } from '../../types.ts';

/** Parses a printed amount into minor units, or null when it is not a valid amount. */
export function tryParseAmount(text: string, currency: Currency): Minor | null {
  if (!isCurrency(currency)) return null;
  try {
    return parseAmount(text, currency);
  } catch (error) {
    if (error instanceof MoneyError || error instanceof SyntaxError || error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

/** 'Rs.' / 'Rs' -> 'LKR'; three letters -> upper-case ISO code; anything else -> null. */
export function normalizeCurrencyCode(text: string): Currency | null {
  const t = text.trim().toUpperCase();
  if (t === 'RS' || t === 'RS.') return 'LKR';
  return isCurrency(t) ? t : null;
}
