/**
 * Finds the amounts in a sentence, so the page can keep each on one line (owner, 9 Dec 2026:
 * amounts never split across lines). Core money writes "Rs 12,450.00" and "USD 3.50" with a space
 * a line can break at; prose the server writes ("8,823 units at Rs 35.4554 (20 Nov)") carries them
 * as plain text. Pure.
 */
import { MINUS } from '@nett/core/money.ts';

export interface AmountRun {
  text: string;
  /** True for an amount: one line, never broken. */
  amount: boolean;
}

/**
 * The shapes `formatMoney` and `formatMoneyWhole` produce: an optional sign, the symbol ("Rs ",
 * "$", "A$") or a three-letter code and a space ("USD "), then grouped digits and any fraction.
 */
const AMOUNT = new RegExp(`[${MINUS}+]?(?:Rs |[A-Z]{3} |[AS]\\$|[$€£₹])\\d[\\d,]*(?:\\.\\d+)?`, 'gu');

/** The text split into runs, amounts marked; joined back, the runs are the text exactly. */
export function amountRuns(text: string): AmountRun[] {
  const runs: AmountRun[] = [];
  let at = 0;
  for (const match of text.matchAll(AMOUNT)) {
    const start = match.index;
    if (start > at) runs.push({ text: text.slice(at, start), amount: false });
    runs.push({ text: match[0], amount: true });
    at = start + match[0].length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), amount: false });
  return runs;
}
