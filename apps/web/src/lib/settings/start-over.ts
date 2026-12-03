/** Start over's typed confirmation and its server step (Settings). Pure, so the screen and the action agree. */
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

/** What the person types to confirm. */
export const START_OVER_PHRASE = 'start over';

/**
 * Whether the typed text confirms. Case and surrounding spaces do not matter: an iPhone keyboard
 * capitalises the first letter ("Start over").
 */
export function isStartOverConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && typed.trim().toLowerCase() === START_OVER_PHRASE;
}

export interface StartOverSteps<T> {
  /** Wipes the ledger (workspace.resetWorkspace through mutate). */
  reset: () => Promise<ActionResult<T>>;
  /** After a reset that committed: the owner's stored files. */
  afterReset: () => Promise<void>;
}

/**
 * The server side of Start over: nothing runs unless the typed text confirms (the dialog is not
 * the only guard), and stored files go only after the reset succeeded.
 */
export async function startOver<T>(typed: unknown, steps: StartOverSteps<T>): Promise<ActionResult<T>> {
  if (!isStartOverConfirmation(typed)) return { ok: false, error: uiError('invalid_input') };
  const result = await steps.reset();
  if (result.ok) await steps.afterReset();
  return result;
}
