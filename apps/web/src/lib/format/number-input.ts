/** What a number field says when its text has a comma Nett will not guess about. Pure. */
import { readDecimal } from '@nett/core/money.ts';

/** Shown under (or for) an amount, price or quantity with a decimal comma or odd grouping. */
export const COMMA_REFUSAL =
  'Use a dot for decimals, like 2.5, and commas only between thousands, like 1,250';

/**
 * The refusal for text that is a number but for a comma in the wrong place ('2,5', '1,00,000'):
 * core refuses it rather than guess (`readDecimal`). Null for anything else, including empty text.
 */
export function commaRefusal(text: string): string | null {
  const read = readDecimal(text);
  return !read.ok && read.reason === 'misplaced-comma' ? COMMA_REFUSAL : null;
}
