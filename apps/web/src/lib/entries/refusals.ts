/**
 * Refusals the entry use-cases explain themselves, in the web's words (pure). The server marks a
 * future day with `detail: { field: 'date', reason: 'future' }` (D-071).
 */
import type { NettError } from '@nett/server/errors.ts';
import type { ActionResult } from '@/lib/data/result';
import { explainRefusal } from '@/lib/ui-error';
import type { UiError, UiErrorExplain } from '@/lib/ui-error';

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
 * Add's and Settle up's refusals: a future day, and a likely bank feed duplicate, which the sheet
 * offers to record anyway (Add anyway, Settle anyway).
 */
export function explainEntryRefusal(title: string): UiErrorExplain {
  const futureDate = explainFutureDate(title);
  const duplicate = explainRefusal('bank_feed_duplicate', title);
  return (error: NettError) => duplicate(error) ?? futureDate(error);
}

/**
 * What "… anyway" sends after a likely bank feed duplicate (D-128, D-134): the same entry with
 * `confirmNotDuplicate`, only once the person has seen the refusal. Null for any other refusal.
 */
export function anywayInput<T extends object>(
  error: { refusal?: string },
  input: T,
): (T & { confirmNotDuplicate: true }) | null {
  return error.refusal === 'bank_feed_duplicate' ? { ...input, confirmNotDuplicate: true } : null;
}

/** What a sheet does after an Add or Settle up write: done, offer "… anyway", or show the problem. */
export type EntryWriteNext<I, D> =
  | { kind: 'done'; data: D }
  | { kind: 'anyway'; error: UiError; resend: I & { confirmNotDuplicate: true } }
  | { kind: 'problem'; error: UiError };

/**
 * The branch after an entry write (D-134): a likely bank feed duplicate offers "… anyway", which
 * resends the same entry with `confirmNotDuplicate`; any other refusal is shown as it is.
 */
export function afterEntryWrite<I extends object, D>(
  result: ActionResult<D>,
  input: I,
): EntryWriteNext<I, D> {
  if (result.ok) return { kind: 'done', data: result.data };
  const resend = anywayInput(result.error, input);
  return resend === null
    ? { kind: 'problem', error: result.error }
    : { kind: 'anyway', error: result.error, resend };
}
