/**
 * What Delete account runs on the server (lib/actions/account.ts, D-107): the shared
 * accountDeletion.deleteAccount with this app's Storage, Auth Admin and log, then a local sign-out.
 * In dev fixture mode nothing is deleted.
 */
import 'server-only';
import { accountDeletion, NettError } from '@nett/server';
import type { Actor } from '@nett/server';
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { DELETE_ACCOUNT_PHRASE, isDeleteAccountConfirmation } from '@nett/server/typed-confirmation.ts';
import { publicEnv, serverEnv } from '@/env';
import type { Viewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { deleteStepLogScope } from '@/lib/settings/delete-account';
import type { DeleteAccountSteps } from '@/lib/settings/delete-account';
import { sleep } from '@/lib/sleep';
import { createSupabaseServer } from '@/lib/supabase/server';

/**
 * How long each call to Storage or Auth may take while deleting (the files, the auth user, the sweep
 * after it). A silent connection is then an answer (stopped, or a lost answer the existence check
 * settles), well inside the function's own time limit, never a request the platform has to kill.
 */
const DELETE_STEP_TIMEOUT_MS = 20_000;

/** Dev fixture mode: as slow as a real call, and nothing to delete. */
const FIXTURE_LATENCY_MS = 350;

function fixtureSteps(): DeleteAccountSteps {
  return {
    run: async (typed) => {
      await sleep(FIXTURE_LATENCY_MS);
      // The phrase is refused here too, so the screens behave as against a real server.
      if (!isDeleteAccountConfirmation(typed)) {
        throw new NettError('invalid_input', `Type ${DELETE_ACCOUNT_PHRASE} to confirm.`);
      }
      const revoked = { devices: 0, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 0, apnsTokens: 0 };
      return { status: 'deleted', revoked, filesRemoved: 0, lateFilesRemoved: 0, authLogRemoved: 0 };
    },
    signOut: async () => {
      // No session in fixture mode.
    },
    log: logServerError,
  };
}

function realSteps(actor: Actor, now: Date): DeleteAccountSteps {
  const config = { url: publicEnv().NEXT_PUBLIC_SUPABASE_URL, secretKey: serverEnv().SUPABASE_SECRET_KEY };
  const ports: accountDeletion.AccountDeletionPorts = {
    storage: config,
    authAdmin: createAuthAdmin(config),
    onStepError: (step, error) => {
      logServerError(deleteStepLogScope(actor.userId, step), error);
    },
  };
  return {
    run: async (typed) =>
      keepAlive(
        accountDeletion.deleteAccount(getSql(), actor, ports, {
          confirmation: typed,
          now,
          acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
          stepTimeoutMs: DELETE_STEP_TIMEOUT_MS,
        }),
      ),
    signOut: async () => {
      const supabase = await createSupabaseServer();
      // Local: every session already ended with the account. supabase-js removes the cookies before
      // it calls Auth, and takes Auth's 404 for the deleted user as signed out.
      await supabase.auth.signOut({ scope: 'local' });
    },
    log: logServerError,
  };
}

/** The steps for whoever is looking: the real deletion, or nothing in fixture mode. */
export function deleteAccountSteps(viewer: Viewer): DeleteAccountSteps {
  return viewer.kind === 'fixture' ? fixtureSteps() : realSteps(viewer.actor, viewer.now);
}
