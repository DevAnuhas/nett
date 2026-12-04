/**
 * Start over's server step (Settings): the typed confirmation and the first day are checked here
 * too, since the sheet is not the only guard, and the limit's refusal is said in the app's words.
 * Pure, so the action and its tests agree.
 */
import { z } from 'zod';
import { ISO_DATE_FORMAT } from '@nett/core/ledger/dates.ts';
import { isStartOverConfirmation } from '@nett/core/typed-phrase.ts';
import type { NettError } from '@nett/server/errors.ts';
import { RESETS_PER_HOUR } from '@nett/server/workspace.ts';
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
 * The limit's refusal in the app's words (StartOverModel): "You can start over 3 times an hour. Try
 * again in 20 minutes.", the wait rounded up to whole minutes. Other refusals keep their own copy.
 */
export function startOverRefusal(error: NettError): { title: string; message: string } | undefined {
  const wait = error.detail?.retryAfter;
  if (error.code !== 'rate_limited' || typeof wait !== 'number' || !Number.isFinite(wait) || wait <= 0) {
    return undefined;
  }
  const minutes = Math.ceil(wait / 60);
  return {
    title: 'Too many requests',
    message: `You can start over ${RESETS_PER_HOUR} times an hour. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
  };
}
