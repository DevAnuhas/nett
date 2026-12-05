/**
 * What Delete account says once the server has answered (D-107), in one place for every app: the
 * web shows it (apps/web/src/lib/settings/delete-account.ts re-exports it) and the app API sends it
 * with its answers, which the iPhone shows as they come. Pure, so tests can hold the copy to each
 * outcome. Every sentence is draft wording for the owner.
 */
import type { DeleteAccountStep } from './account-deletion.ts';

/** A heading and the sentences under it. */
export interface DeleteAccountWords {
  title: string;
  message: string;
}

/** A failure before anything changed (the first step throws, in one transaction), by error code. */
export const NOTHING_DELETED = {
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
} as const satisfies Record<string, DeleteAccountWords>;

/** What is already gone, what is still here, and what to do, by the step the deletion stopped at. */
const STOPPED: Readonly<Record<'files' | 'account', string>> = {
  files:
    'Your phones, agents and alerts are disconnected, and some of your files may already be gone. Your account and your ledger are still here. Try again to finish.',
  account:
    'Your phones, agents and alerts are disconnected, and your files are deleted. Your account and your ledger are still here. Try again to finish.',
};

/** A deletion that stopped partway: trying again finishes it. */
export function stoppedWords(stoppedAt: 'files' | 'account'): DeleteAccountWords {
  return { title: 'Your account isn’t deleted yet', message: STOPPED[stoppedAt] };
}

/**
 * Auth was asked to delete the account and its answer was lost; whether it is gone could not be
 * checked. Never "still here": trying again finishes it, or finds the account gone and signs out.
 */
export const UNCONFIRMED_WORDS: DeleteAccountWords = {
  title: 'Nett couldn’t confirm your account is deleted',
  message:
    'Your phones, agents and alerts are disconnected, and your files are deleted. Nett asked for your account to be deleted but couldn’t confirm it went through. Try again: if it did, you’ll be signed out.',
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
