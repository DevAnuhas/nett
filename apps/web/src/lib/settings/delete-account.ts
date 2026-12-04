/**
 * Delete account's typed confirmation and what the server says afterwards (Settings, D-107). Pure,
 * so the screen and the action agree and tests can hold the copy to each outcome. Every sentence is
 * draft wording for the owner.
 */
import { NettError } from '@nett/server/errors.ts';
import type { DeleteAccountResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { matchesTypedPhrase } from '@/lib/feedback/typed-confirmation';
import { toUiError, uiError } from '@/lib/ui-error';
import type { UiError } from '@/lib/ui-error';

/** What the person types to confirm. */
export const DELETE_ACCOUNT_PHRASE = 'delete my account';

/** Where a browser lands once its account is deleted: public, signed out. */
export const ACCOUNT_DELETED_PATH = '/account-deleted';

/** Whether the typed text confirms, by the ConfirmSheet's own rule. Anything but a string is refused. */
export function isDeleteAccountConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && matchesTypedPhrase(typed, DELETE_ACCOUNT_PHRASE);
}

/** A failure before anything changed (the first step throws, in one transaction). */
const NOTHING_DELETED = {
  permission_denied: {
    title: 'Can’t delete this account',
    message: 'The demo workspace can’t be deleted.',
  },
  unexpected: {
    title: 'Nothing was deleted',
    message: 'Nett couldn’t start deleting your account. Try again in a moment.',
  },
} as const;

/** A deletion that stopped partway: what is already gone, what is still here, and what to do. */
const STOPPED: Record<'files' | 'account', string> = {
  files:
    'Your phones, agents and alerts are disconnected, and some of your files may already be gone. Your account and your ledger are still here. Try again to finish.',
  account:
    'Your phones, agents and alerts are disconnected, and your files are deleted. Your account and your ledger are still here. Try again to finish.',
};

/** The error the screen shows for a deletion that stopped at a step (retrying finishes it). */
export function stoppedError(stoppedAt: 'files' | 'account'): UiError {
  return {
    code: 'unexpected',
    title: 'Your account isn’t deleted yet',
    message: STOPPED[stoppedAt],
    retryable: true,
  };
}

export interface DeleteAccountSteps {
  /** Runs accountDeletion.deleteAccount for the signed-in person. */
  run: () => Promise<DeleteAccountResult>;
  /** After a deletion: this browser's cookies (every session already ended with the account). */
  signOut: () => Promise<void>;
  /** The server log, for an error that is not a NettError. */
  log: (scope: string, error: unknown) => void;
}

/** The deletion itself; a throw means nothing changed, and becomes "Nothing was deleted" (or the demo refusal). */
async function run(steps: DeleteAccountSteps): Promise<ActionResult<DeleteAccountResult>> {
  try {
    return { ok: true, data: await steps.run() };
  } catch (error) {
    if (!(error instanceof NettError)) steps.log('web.delete_account', error);
    return { ok: false, error: toUiError(error, NOTHING_DELETED) };
  }
}

/**
 * The server side of Delete account: nothing runs unless the typed text confirms (the sheet is not
 * the only guard). A deletion that went through clears this browser's session even if that fails
 * (the session check treats the ended session as signed out anyway).
 */
export async function deleteAccountFlow(
  typed: unknown,
  steps: DeleteAccountSteps,
): Promise<ActionResult<null>> {
  if (!isDeleteAccountConfirmation(typed)) return { ok: false, error: uiError('invalid_input') };
  const result = await run(steps);
  if (!result.ok) return result;
  if (result.data.status === 'stopped') return { ok: false, error: stoppedError(result.data.stoppedAt) };
  try {
    await steps.signOut();
  } catch (error) {
    steps.log('web.delete_account.sign_out', error);
  }
  return { ok: true, data: null };
}
