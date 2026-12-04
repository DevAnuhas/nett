/**
 * What Delete account says after the server answers (Settings, D-107). Pure, so tests can hold the
 * copy to each outcome. The typed phrase is checked by the deletion itself (accountDeletion
 * .deleteAccount, by the sheet's own rule), so every app is held to it. Every sentence is draft
 * wording for the owner.
 */
import { NettError } from '@nett/server/errors.ts';
import type { DeleteAccountStep } from '@nett/server/account-deletion.ts';
import type { DeleteAccountResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { toUiError } from '@/lib/ui-error';
import type { UiError } from '@/lib/ui-error';

/** What the person types to confirm, and the rule that checks it: the server's own. */
export { DELETE_ACCOUNT_PHRASE, isDeleteAccountConfirmation } from '@nett/server/typed-confirmation.ts';

/** Where a browser lands once its account is deleted: public, signed out. */
export const ACCOUNT_DELETED_PATH = '/account-deleted';

/** The same, when the sweep after the account failed, so a file may still be in storage. */
export const ACCOUNT_DELETED_FILES_LEFT_PATH = '/account-deleted/files-left';

/**
 * Which "deleted" page tells the truth about the files: the plain one only when the sweep after the
 * account went through (lateFilesRemoved is a count, not null).
 */
export function accountDeletedPath(lateFilesRemoved: number | null): string {
  return lateFilesRemoved === null ? ACCOUNT_DELETED_FILES_LEFT_PATH : ACCOUNT_DELETED_PATH;
}

/** A failure before anything changed (the first step throws, in one transaction). */
const NOTHING_DELETED = {
  invalid_input: {
    title: 'Nothing was deleted',
    message: 'Type delete my account to confirm.',
  },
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

/**
 * Auth was asked to delete the account and its answer was lost; whether it is gone could not be
 * checked. Never "still here": trying again finishes it, or finds the account gone and signs out.
 */
export const UNCONFIRMED_ERROR: UiError = {
  code: 'unexpected',
  title: 'Nett couldn’t confirm your account is deleted',
  message:
    'Your phones, agents and alerts are disconnected, and your files are deleted. Nett asked for your account to be deleted but couldn’t confirm it went through. Try again: if it did, you’ll be signed out.',
  retryable: true,
};

/** Steps whose failure can concern an account that is already gone: only the owner id says whose. */
const AFTER_ACCOUNT: ReadonlySet<DeleteAccountStep> = new Set(['confirm', 'auth_log', 'late_files']);

/**
 * The server log's scope for a failed step. Once the account may be gone, its id (a random UUID,
 * nothing else) is the only way an operator can check it, purge Auth's audit log or remove late
 * files for it; before, the log needs no id.
 */
export function deleteStepLogScope(userId: string, step: DeleteAccountStep): string {
  return AFTER_ACCOUNT.has(step) ? `account.delete.${step} owner=${userId}` : `account.delete.${step}`;
}

export interface DeleteAccountSteps {
  /** Runs accountDeletion.deleteAccount for the signed-in person, with what they typed. */
  run: (typed: unknown) => Promise<DeleteAccountResult>;
  /** After a deletion: this browser's cookies (every session already ended with the account). */
  signOut: () => Promise<void>;
  /** The server log, for an error that is not a NettError. */
  log: (scope: string, error: unknown) => void;
}

/** The deletion itself; a throw means nothing changed, and becomes "Nothing was deleted" (or the refusal). */
async function run(steps: DeleteAccountSteps, typed: unknown): Promise<ActionResult<DeleteAccountResult>> {
  try {
    return { ok: true, data: await steps.run(typed) };
  } catch (error) {
    if (!(error instanceof NettError)) steps.log('web.delete_account', error);
    return { ok: false, error: toUiError(error, NOTHING_DELETED) };
  }
}

/**
 * The server side of Delete account. What the person typed goes to the deletion as it is, which
 * refuses anything but the phrase before it changes anything (the sheet is not the only guard). A
 * deletion that went through, here or in another tab, clears this browser's session even if that
 * fails (the session check treats the ended session as signed out anyway), and names the page to
 * land on.
 */
export async function deleteAccountFlow(
  typed: unknown,
  steps: DeleteAccountSteps,
): Promise<ActionResult<{ landing: string }>> {
  const result = await run(steps, typed);
  if (!result.ok) return result;
  if (result.data.status === 'stopped') return { ok: false, error: stoppedError(result.data.stoppedAt) };
  if (result.data.status === 'unconfirmed') return { ok: false, error: UNCONFIRMED_ERROR };
  try {
    await steps.signOut();
  } catch (error) {
    steps.log('web.delete_account.sign_out', error);
  }
  return { ok: true, data: { landing: accountDeletedPath(result.data.lateFilesRemoved) } };
}
