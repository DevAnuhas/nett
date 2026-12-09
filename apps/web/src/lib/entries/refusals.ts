/**
 * Refusals the entry use-cases explain themselves, in the web's words (pure). The server marks a
 * future day with `detail: { field: 'date', reason: 'future' }` (D-071).
 */
import type { NettError } from '@nett/server/errors.ts';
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

/**
 * Add's refusals: a future day, and a payment the bank feed may already have, in the server's
 * words (D-128). The second names its refusal, so the sheet can offer Add anyway.
 */
export function explainAddRefusal(title: string): UiErrorExplain {
  const futureDate = explainFutureDate(title);
  return (error: NettError) =>
    error.code === 'conflict' && error.detail?.refusal === 'bank_feed_duplicate'
      ? { title, message: error.message, refusal: 'bank_feed_duplicate' }
      : futureDate(error);
}
