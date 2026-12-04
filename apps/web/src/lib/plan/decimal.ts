import { readDecimal } from '@nett/core/money.ts';
import { commaRefusal } from '@/lib/format/number-input';

/**
 * '35.4554' at scale 6 -> 35455400. Exact integer scaling for prices and quantities. A comma is
 * read only as a thousands separator ('1,234.5'); '35,4554' or '2,5' is refused (null), never
 * read as 354554 or 25 (`readDecimal`). Pure.
 */
export function parseScaled(text: string, scale: number): number | null {
  const read = readDecimal(text);
  if (!read.ok || read.whole.length > 12 || read.fraction.length > scale) return null;
  const value = BigInt(read.whole) * 10n ** BigInt(scale) + BigInt(read.fraction.padEnd(scale, '0') || '0');
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** A price or quantity field: its value at `scale`, and what to say when a comma is misplaced. */
export function scaledField(text: string, scale: number): { value: number | null; refusal: string | null } {
  return { value: parseScaled(text, scale), refusal: commaRefusal(text) };
}
