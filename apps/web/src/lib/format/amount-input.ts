/** Parses what a person types into an amount field. Exact (core parseAmount), never floats. */
import { MoneyError, parseAmount } from '@nett/core/money.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import { commaRefusal } from './number-input.ts';

export type AmountInputResult = { ok: true; minor: Minor | null } | { ok: false; error: string };

export function parseAmountInput(text: string, currency: Currency): AmountInputResult {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, minor: null };
  if (/^[-−(]/u.test(trimmed)) return { ok: false, error: 'Enter the amount without a minus sign' };
  try {
    return { ok: true, minor: parseAmount(trimmed, currency) };
  } catch (error) {
    if (error instanceof MoneyError) {
      return {
        ok: false,
        error:
          commaRefusal(trimmed) ??
          (currency === 'LKR' ? 'Enter an amount like 1,250.00' : 'Enter a valid amount'),
      };
    }
    throw error;
  }
}
