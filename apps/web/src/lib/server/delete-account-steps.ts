/**
 * What Delete account runs on the server (lib/actions/account.ts, D-107): the shared
 * accountDeletion.deleteAccount with this app's Storage, Auth Admin and log, then a local sign-out.
 * In dev fixture mode nothing is deleted.
 */
import 'server-only';
import { accountDeletion } from '@nett/server';
import type { Actor } from '@nett/server';
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { publicEnv, serverEnv } from '@/env';
import type { Viewer } from '@/lib/data/viewer';
import { getSql, keepAlive, WRITE_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import type { DeleteAccountSteps } from '@/lib/settings/delete-account';
import { sleep } from '@/lib/sleep';
import { createSupabaseServer } from '@/lib/supabase/server';

/** Dev fixture mode: as slow as a real call, and nothing to delete. */
const FIXTURE_LATENCY_MS = 350;

function fixtureSteps(): DeleteAccountSteps {
  return {
    run: async () => {
      await sleep(FIXTURE_LATENCY_MS);
      const revoked = { devices: 0, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 0, apnsTokens: 0 };
      return { status: 'deleted', revoked, filesRemoved: 0, lateFilesRemoved: 0 };
    },
    signOut: async () => {
      // No session in fixture mode.
    },
    log: logServerError,
  };
}

/** The server log's scope for a failed step. After the account went, only its id tells an operator whose files to remove. */
function stepScope(actor: Actor, step: accountDeletion.DeleteAccountStep): string {
  return step === 'late_files' ? `account.delete.late_files owner=${actor.userId}` : `account.delete.${step}`;
}

function realSteps(actor: Actor, now: Date): DeleteAccountSteps {
  const config = { url: publicEnv().NEXT_PUBLIC_SUPABASE_URL, secretKey: serverEnv().SUPABASE_SECRET_KEY };
  const ports: accountDeletion.AccountDeletionPorts = {
    storage: config,
    authAdmin: createAuthAdmin(config),
    onStepError: (step, error) => {
      logServerError(stepScope(actor, step), error);
    },
  };
  return {
    run: async () =>
      keepAlive(
        accountDeletion.deleteAccount(getSql(), actor, ports, {
          now,
          acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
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
