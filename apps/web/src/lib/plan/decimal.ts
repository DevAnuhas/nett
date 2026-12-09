import { readDecimal } from '@nett/core/money.ts';
import { commaRefusal } from '@/lib/format/number-input';

/** How many digits a whole part really has: leading zeros ('0000001') do not make a number large. */
function significantDigits(whole: string): number {
  return whole.replace(/^0+/u, '').length;
}

/**
 * '35.4554' at scale 6 -> 35455400. Exact integer scaling for prices and quantities. A comma is
 * read only as a thousands separator ('1,234.5'); '35,4554' or '2,5' is refused (null), never
 * read as 354554 or 25 (`readDecimal`). Pure.
 */
export function parseScaled(text: string, scale: number): number | null {
  const read = readDecimal(text);
  if (!read.ok || significantDigits(read.whole) > 12 || read.fraction.length > scale) return null;
  const value = BigInt(read.whole) * 10n ** BigInt(scale) + BigInt(read.fraction.padEnd(scale, '0') || '0');
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** How a price or quantity field reads its text: its scale, and its words for text it cannot read. */
export interface ScaledFieldShape {
  scale: number;
  /**
   * What to say when the text is not a number, or has more decimals than `scale`: the iPhone app's
   * words for the same field.
   */
  unreadable: string;
}

/**
 * A price or quantity field: its value at `scale`, or why the text cannot be read. Whenever there
 * is text and no value there is a reason, so a field is never marked wrong without one; empty text
 * is neither.
 */
export function scaledField(
  text: string,
  { scale, unreadable }: ScaledFieldShape,
): { value: number | null; refusal: string | null } {
  const value = parseScaled(text, scale);
  if (value !== null || text.trim() === '') return { value, refusal: null };
  const comma = commaRefusal(text);
  if (comma !== null) return { value, refusal: comma };
  const read = readDecimal(text);
  if (!read.ok || read.fraction.length > scale) return { value, refusal: unreadable };
  // The iPhone app has no words for this one: a number too large for the ledger to hold.
  return { value, refusal: 'Enter a smaller number' };
}

/** A goal's quantity: thousandths of a unit ("2.5 perch"). The iPhone app's words (PlanDrafts). */
export const QUANTITY: ScaledFieldShape = { scale: 3, unreadable: 'Type how many units, like 15 or 2.5.' };

/** A fund's unit price: millionths of a rupee, as funds publish it. The iPhone app's words. */
export const UNIT_PRICE: ScaledFieldShape = {
  scale: 6,
  unreadable: 'Type the price per unit, up to six decimals, like 35.4554.',
};
