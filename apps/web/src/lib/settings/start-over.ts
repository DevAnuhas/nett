/**
 * Start over's server step (Settings): the typed confirmation and the first day are checked here
 * too, since the sheet is not the only guard, and the limit's refusal keeps the server's words.
 * Pure, so the action and its tests agree.
 */
import { z } from 'zod';
import { ISO_DATE_FORMAT } from '@nett/core/ledger/dates.ts';
import { isStartOverConfirmation } from '@nett/core/typed-phrase.ts';
import type { NettError } from '@nett/server/errors.ts';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

/** What the screen sends: what was typed (the app API's limit, 100) and the first day Nett counts. */
const INPUT = z.strictObject({
  confirmation: z.string().max(100),
  trackFrom: z.string().regex(ISO_DATE_FORMAT),
});

export interface StartOverSteps<T> {
  /** Wipes the ledger from the day picked (workspace.resetWorkspace through mutate). */
  reset: (trackFrom: string) => Promise<ActionResult<T>>;
  /** After a reset that committed: the owner's stored files. */
  afterReset: () => Promise<void>;
}

/**
 * The server side of Start over: nothing runs unless the typed text confirms and the first day has
 * the YYYY-MM-DD shape (the use-case checks it is real and not after today), and stored files go
 * only after the reset succeeded.
 */
export async function startOver<T>(input: unknown, steps: StartOverSteps<T>): Promise<ActionResult<T>> {
  const parsed = INPUT.safeParse(input);
  if (!parsed.success || !isStartOverConfirmation(parsed.data.confirmation)) {
    return { ok: false, error: uiError('invalid_input') };
  }
  const result = await steps.reset(parsed.data.trackFrom);
  if (result.ok) await steps.afterReset();
  return result;
}

/**
 * The limit's refusal in the server's own words, as the app shows them: "You started over 3 times
 * in the last hour. Try again in 20 minutes." (workspace.resetWorkspace). Other refusals keep the
 * web's copy for their code.
 */
export function startOverRefusal(error: NettError): { title: string; message: string } | undefined {
  return error.code === 'rate_limited' ? { title: 'Too many requests', message: error.message } : undefined;
}
