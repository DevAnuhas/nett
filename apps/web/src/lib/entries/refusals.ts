/**
 * Refusals the entry use-cases explain themselves, in the web's words (pure). The server marks a
 * future day with `detail: { field: 'date', reason: 'future' }` (D-071).
 */
import type { NettError } from '@nett/server/errors.ts';
import { explainRefusal } from '@/lib/ui-error';
import type { UiErrorExplain } from '@/lib/ui-error';

/** The iPhone app's words for a day after today. */
export const FUTURE_DATE = "The date can't be in the future.";

/** Explains a refused future day under `title` ("Not added", the app's); anything else keeps the generic copy. */
export function explainFutureDate(title: string): UiErrorExplain {
  return (error: NettError) =>
    error.code === 'invalid_input' && error.detail?.field === 'date' && error.detail.reason === 'future'
      ? { title, message: FUTURE_DATE }
      : undefined;
}

/** Add's refusals: a future day, and a likely bank feed duplicate, which the sheet offers to add anyway. */
export function explainAddRefusal(title: string): UiErrorExplain {
  const futureDate = explainFutureDate(title);
  const duplicate = explainRefusal('bank_feed_duplicate', title);
  return (error: NettError) => duplicate(error) ?? futureDate(error);
}
