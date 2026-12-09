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

/** How a price or quantity field reads its text: its scale, and an example for the refusal. */
export interface ScaledFieldShape {
  scale: number;
  /** "35.4554" for a price, "15" for a quantity: said when the text is not a number. */
  example: string;
}

/**
 * A price or quantity field: its value at `scale`, or why the text cannot be read. Whenever there
 * is text and no value there is a reason, so a field is never marked wrong without one; empty text
 * is neither.
 */
export function scaledField(
  text: string,
  { scale, example }: ScaledFieldShape,
): { value: number | null; refusal: string | null } {
  const value = parseScaled(text, scale);
  if (value !== null || text.trim() === '') return { value, refusal: null };
  const comma = commaRefusal(text);
  if (comma !== null) return { value, refusal: comma };
  const read = readDecimal(text);
  if (!read.ok) return { value, refusal: `Enter a number like ${example}` };
  if (read.fraction.length > scale) {
    return { value, refusal: `Use at most ${scale} ${scale === 1 ? 'decimal' : 'decimals'}` };
  }
  return { value, refusal: 'Enter a smaller number' };
}

/** A goal's quantity: thousandths of a unit ("2.5 perch"). */
export const QUANTITY: ScaledFieldShape = { scale: 3, example: '15' };

/** A fund's unit price: millionths of a rupee, as funds publish it. */
export const UNIT_PRICE: ScaledFieldShape = { scale: 6, example: '35.4554' };
