/**
 * Amounts across the model boundary (docs/ai.md §4, contracts-ai-model.ts ModelAmount): decimal
 * strings in major units with the currency's minor digits ('-4000.00'), written and read with
 * `@nett/core/money.ts`. Never a float, never a division. Pure.
 */
import { formatPlain, MoneyError, parseAmount } from '@nett/core/money.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import type { ModelAmount } from '../contracts-ai-model.ts';

/** A non-negative amount as the schema lets the model write one: digits, then an optional fraction. */
export const MODEL_AMOUNT_PATTERN = String.raw`^\d{1,13}(\.\d{1,3})?$`;
const SHAPE = new RegExp(MODEL_AMOUNT_PATTERN, 'u');

/** Minor units as the model reads them: '-4000.00' for -400000 LKR. */
export function toModelAmount(minor: Minor, currency: Currency): ModelAmount {
  const plain = formatPlain(minor, currency).replaceAll(',', '');
  return minor < 0 ? `-${plain}` : plain;
}

/**
 * A non-negative model amount back in minor units, or null when it is not one in this currency
 * (a sign, a comma, more decimals than the currency has, or out of range): the validator then asks.
 */
export function fromModelAmount(text: string, currency: Currency): Minor | null {
  if (!SHAPE.test(text)) return null;
  try {
    return parseAmount(text, currency);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}
