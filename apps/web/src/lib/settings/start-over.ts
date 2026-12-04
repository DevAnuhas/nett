/** Start over's typed confirmation and its server step (Settings). Pure, so the screen and the action agree. */
import { isStartOverConfirmation } from '@nett/core/typed-phrase.ts';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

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
