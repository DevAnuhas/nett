/**
 * Deleting an account from the app (docs/ios/API.md "Delete account"): the web's Settings › Delete
 * account as two endpoints, on the one shared use-case (accountDeletion.deleteAccount, D-107). The
 * app adds nothing of its own to the deletion: the typed phrase, the order of the steps, the audit
 * rows and the honest outcomes are the use-case's.
 *
 * - `GET /v1/account/deletion`: what deleting removes (accountDeletion.accountDeletionList), the
 *   phrase, and whether this is the demo.
 * - `POST /v1/account/delete { confirmation }`: runs the deletion. A refusal in its first step
 *   (the phrase, the demo, the database) changed nothing and is an error; every outcome after it
 *   is an answer: deleted, stopped at a named step, or unconfirmed. The last two carry the web's
 *   words for them (account-deletion-words.ts), which the app shows as they come.
 */
import { access, accountDeletion } from '@nett/server';
import { UNCONFIRMED_WORDS, deleteStepLogScope, stoppedWords } from '@nett/server/account-deletion-words.ts';
import type { DeleteAccountWords } from '@nett/server/account-deletion-words.ts';
import type { DeleteAccountResult } from '@nett/server/contracts.ts';
import type { Ctx } from '@nett/server/db.ts';
import { DELETE_ACCOUNT_PHRASE } from '@nett/server/typed-confirmation.ts';
import { AppApiError, parseWith } from './errors.ts';
import { noInput, own, read } from './routes.ts';
import type { OwnEnv, Route } from './routes.ts';
import { deleteAccountBody } from './schemas.ts';

/**
 * How long each database step of a deletion waits for a connection, and each call to Storage or
 * Auth may take. The whole request's worst case, before and during the deletion:
 *
 * - before it: the key set (jose's 5 s, only when not cached), the session check (8 s,
 *   SESSION_CHECK_TIMEOUT_MS), the rate count's connection (5 s, the handler's bound for own
 *   routes): 18 s;
 * - the deletion: step 1's connection, the check whether the account is gone, the Auth log purge
 *   and the stop's audit row (5 s each), and Storage or Auth three times (the files, the account,
 *   the sweep after it: 15 s each): 4 × 5 s + 3 × 15 s = 65 s.
 *
 * About 85 s with the queries themselves. Supabase's wall clock (150 s free, 400 s paid) is per
 * WORKER, and a worker serves several requests, so the platform can still cut a deletion inside
 * its own budget: the app gets a 546 or 504 without the API's envelope, which it treats as "could
 * not confirm" (docs/ios/API.md). Every step is safe to run again.
 */
export const DELETE_ACQUIRE_TIMEOUT_MS = 5000;
export const DELETE_STEP_TIMEOUT_MS = 15_000;

/** GET /v1/account/deletion: what the app's Delete account screen shows. */
export interface AccountDeletionView {
  /** What deleting the account removes, in the web's words and order. */
  deletes: string[];
  /** What to type to confirm ("delete my account"). */
  phrase: string;
  /** The demo workspace cannot be deleted (the web says so). */
  isDemo: boolean;
}

/**
 * POST /v1/account/delete: what happened, once the deletion got past its first step. Every answer
 * but `deleted` carries the web's heading and sentences for it.
 */
export type DeleteAccountAnswer =
  | {
      /** The account is gone (here, or by another deletion that finished first). */
      status: 'deleted';
      /** The sweep after the account failed, so a stored file may be left (the web's "files left"). */
      filesLeft: boolean;
    }
  | ({
      /** Stopped partway: the account and its ledger are still there; trying again finishes it. */
      status: 'stopped';
      stoppedAt: 'files' | 'account';
    } & DeleteAccountWords)
  | ({
      /** Auth's answer was lost and the check could not be made: trying again settles it. */
      status: 'unconfirmed';
    } & DeleteAccountWords);

export async function accountDeletionView(ctx: Ctx): Promise<AccountDeletionView> {
  const profile = await access.getProfile(ctx);
  return {
    deletes: accountDeletion.accountDeletionList(),
    phrase: DELETE_ACCOUNT_PHRASE,
    isDemo: profile.isDemo,
  };
}

/** The use-case's outcome as the app is told it: the web's words, no counts it has no use for. */
export function answerFor(result: DeleteAccountResult): DeleteAccountAnswer {
  if (result.status === 'stopped') {
    return { status: 'stopped', stoppedAt: result.stoppedAt, ...stoppedWords(result.stoppedAt) };
  }
  if (result.status === 'unconfirmed') return { status: 'unconfirmed', ...UNCONFIRMED_WORDS };
  // Deleted here, or already deleted by another deletion that finished first: gone either way.
  return { status: 'deleted', filesLeft: result.lateFilesRemoved === null };
}

/**
 * POST /v1/account/delete. Without Storage and Auth Admin (no secret key in the function) nothing
 * starts: a deletion that switched everything off and then could not finish would only leave the
 * person stranded. That is a switched-off endpoint (409, words the app shows as they come), and the
 * function's log says why, as Start over's missing key does.
 */
export async function deleteAccountFromApp(env: OwnEnv, confirmation: string): Promise<DeleteAccountAnswer> {
  const services = env.services.accountDeletion;
  if (services === null) {
    env.onError(new Error('delete account: refused, the function has no secret key (Storage, Auth Admin)'));
    throw new AppApiError(
      'conflict',
      "Deleting your account isn't available right now. Nothing was deleted.",
    );
  }
  const result = await accountDeletion.deleteAccount(
    env.sql,
    env.actor,
    {
      ...services,
      onStepError: (step, error) => {
        const reason = error instanceof Error ? error.message : 'unknown cause';
        env.onError(new Error(`${deleteStepLogScope(env.actor.userId, step)}: ${reason}`));
      },
    },
    {
      confirmation,
      now: env.now,
      acquireTimeoutMs: DELETE_ACQUIRE_TIMEOUT_MS,
      stepTimeoutMs: DELETE_STEP_TIMEOUT_MS,
    },
  );
  return answerFor(result);
}

/** The two routes, read first (endpoints.ts adds them to ROUTES). */
export const ACCOUNT_ROUTES: readonly Route[] = [
  read({ pattern: '/v1/account/deletion', parse: noInput, run: async (ctx) => accountDeletionView(ctx) }),
  own({
    method: 'POST',
    pattern: '/v1/account/delete',
    action: 'account.delete',
    parse: (call) => parseWith(deleteAccountBody, call.body).confirmation,
    run: async (env, confirmation) => deleteAccountFromApp(env, confirmation),
  }),
];
