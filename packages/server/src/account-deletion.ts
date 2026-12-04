/**
 * Deleting an account for good (docs/DECISIONS.md D-107): the web's Settings › Delete account and,
 * later, the iPhone app's API call this one use-case. It runs across the database, Storage and
 * Auth, so it is not one transaction; the steps are ordered so that a stop anywhere leaves an
 * account the person can still sign in to, with nothing new arriving, and calling it again
 * finishes the job:
 *
 * 1. **Switch off every way in but the session** (one transaction as the owner, audited
 *    `account.delete`): refuse the demo workspace, revoke phones (SMS ingest tokens), agent tokens
 *    and OAuth grants, delete web push subscriptions and iPhone push tokens. From here no SMS,
 *    agent or app can add data, and no alert goes out. A failure here throws and changes nothing.
 * 2. **Remove the stored files** under `<userId>/` (statements, receipt photos), through the Storage
 *    API with the secret key. Before the account goes, so a failure leaves the account signed-in-able
 *    and a retry removes the rest: never files nobody can reach or ask about.
 * 3. **Delete the auth user** through the Auth Admin API (the system path). Postgres cascades every
 *    row that references it in one transaction: sessions, identities, passkeys, and every nett table
 *    (all `on delete cascade`), the owner's own activity log included. Then a read as the owner
 *    confirms their profile is gone. Every session ends here, so every browser is signed out (the
 *    session check, ARCHITECTURE.md §8.1); the adapter clears its own cookies or keychain.
 * 4. **Sweep the files once more**: an upload started before step 3 (a statement import in another
 *    tab) can land after step 2. Best effort: the account is already gone.
 *
 * A stop after step 1 is reported (`status: 'stopped'`), audited as `account.delete_stopped`, and
 * handed to `onStepError` for the adapter's log; it is never thrown, so the adapter can say exactly
 * what happened.
 */
import type { Actor, Ctx, Sql } from './db.ts';
import { audit, audited, maybeOne, withUser } from './db.ts';
import type { DeleteAccountResult, RevokedAccess } from './contracts.ts';
import { NettError } from './errors.ts';
import type { AuthAdmin } from './platform/auth-admin.ts';
import { removeOwnerObjects } from './platform/demo-storage.ts';
import type { StorageConfig } from './platform/demo-storage.ts';
import { WORKSPACE_TABLES } from './workspace.ts';

/** A step after the first that failed: the files, the account, or the sweep after it. */
export type DeleteAccountStep = 'files' | 'account' | 'late_files';

export interface AccountDeletionPorts {
  /** Storage REST settings with the project's secret key: the owner's files under `<userId>/`. */
  storage: StorageConfig;
  /** The Auth Admin API (secret key): deletes the auth user. */
  authAdmin: Pick<AuthAdmin, 'deleteUser'>;
  /** Where a failed step's error goes (the adapter's server log). Never shown to the person. */
  onStepError: (step: DeleteAccountStep, error: unknown) => void;
}

export interface DeleteAccountOptions {
  /** Request clock for the revocations (tests inject it). */
  now?: Date;
  /** Passed to the step-1 transaction (withUser): give up on a busy pool before anything runs. */
  acquireTimeoutMs?: number;
}

/**
 * What deleting the account removes, in plain words, each once: everything a reset deletes and
 * everything it keeps (workspace.ts WORKSPACE_TABLES, which classifies every owner table).
 */
export function accountDeletionList(): string[] {
  return [...new Set(Object.values(WORKSPACE_TABLES).map((t) => t.what))];
}

/** Only the person themselves (a web or app session) or an operator deletes an account. */
const MAY_DELETE: ReadonlySet<Actor['type']> = new Set(['web', 'system']);

async function assertNotDemo(ctx: Ctx): Promise<void> {
  const profile = maybeOne(
    await ctx.tx<{ is_demo: boolean }[]>`select is_demo from nett.profiles where owner_id = ${ctx.userId}`,
  );
  if (profile?.is_demo === true) {
    throw new NettError('permission_denied', 'The demo workspace cannot be deleted');
  }
}

/** Step 1: every way in but the session, switched off. Counts only what this call changed. */
async function revokeAccess(ctx: Ctx): Promise<RevokedAccess> {
  if (!MAY_DELETE.has(ctx.actor.type)) {
    throw new NettError('permission_denied', 'Only you can delete your account, signed in to Nett');
  }
  await assertNotDemo(ctx);
  const devices = await ctx.tx`
    update nett.devices set revoked_at = ${ctx.now} where revoked_at is null returning id`;
  const agentTokens = await ctx.tx`
    update nett.agent_tokens set revoked_at = ${ctx.now} where revoked_at is null returning id`;
  const oauthGrants = await ctx.tx`
    update nett.oauth_grants set revoked_at = ${ctx.now} where revoked_at is null returning id`;
  const pushSubscriptions = await ctx.tx`delete from nett.push_subscriptions returning id`;
  const apnsTokens = await ctx.tx`delete from nett.apns_tokens returning id`;
  return {
    devices: devices.count,
    agentTokens: agentTokens.count,
    oauthGrants: oauthGrants.count,
    pushSubscriptions: pushSubscriptions.count,
    apnsTokens: apnsTokens.count,
  };
}

/**
 * Whether the owner's profile is still there after Auth said the user is deleted, read as the owner
 * (RLS): it goes with the auth user, so finding it is a contradiction. Not audited (the log is
 * gone). A read that fails proves nothing either way: Auth's answer stands.
 */
async function profileRemains(sql: Sql, actor: Actor): Promise<boolean> {
  try {
    return await withUser(
      sql,
      actor,
      async ({ tx }) => {
        const rows = await tx<{ n: number }[]>`select count(*)::int as n from nett.profiles`;
        return (maybeOne(rows)?.n ?? 0) > 0;
      },
      { readOnly: true },
    );
  } catch {
    return false;
  }
}

/** The stop, in the owner's activity log (best effort: the log is theirs and still exists). */
async function auditStopped(sql: Sql, actor: Actor, stoppedAt: 'files' | 'account'): Promise<void> {
  await audit(sql, actor, {
    action: 'account.delete_stopped',
    outcome: 'error',
    detail: { stoppedAt },
  }).catch(() => null);
}

/** Removes the owner's stored files: how many Storage removed, or null when it failed (reported). */
async function removeFiles(
  ports: AccountDeletionPorts,
  userId: string,
  step: 'files' | 'late_files',
): Promise<number | null> {
  try {
    return await removeOwnerObjects(ports.storage, userId);
  } catch (error) {
    ports.onStepError(step, error);
    return null;
  }
}

/** Deletes the auth user, then checks the profile went with it. False when either failed (reported). */
async function deleteAuthUser(sql: Sql, actor: Actor, ports: AccountDeletionPorts): Promise<boolean> {
  try {
    await ports.authAdmin.deleteUser(actor.userId);
  } catch (error) {
    ports.onStepError('account', error);
    return false;
  }
  if (await profileRemains(sql, actor)) {
    ports.onStepError('account', new Error('auth user deleted, but the profile is still there'));
    return false;
  }
  return true;
}

/**
 * Deletes the actor's account: see the module comment for the order and what a stop leaves.
 * Throws only from step 1 (nothing changed then): `permission_denied` for the demo workspace or an
 * actor that is not the person, or the database's own error. The caller must have confirmed with
 * the person first.
 */
export async function deleteAccount(
  sql: Sql,
  actor: Actor,
  ports: AccountDeletionPorts,
  opts: DeleteAccountOptions = {},
): Promise<DeleteAccountResult> {
  const revoked = await audited(
    sql,
    actor,
    {
      action: 'account.delete',
      now: opts.now,
      acquireTimeoutMs: opts.acquireTimeoutMs,
      resultDetail: (r) => ({ revoked: r }),
    },
    revokeAccess,
  );

  const filesRemoved = await removeFiles(ports, actor.userId, 'files');
  if (filesRemoved === null) {
    await auditStopped(sql, actor, 'files');
    return { status: 'stopped', stoppedAt: 'files', revoked };
  }

  if (!(await deleteAuthUser(sql, actor, ports))) {
    await auditStopped(sql, actor, 'account');
    return { status: 'stopped', stoppedAt: 'account', revoked, filesRemoved };
  }

  const lateFilesRemoved = await removeFiles(ports, actor.userId, 'late_files');
  return { status: 'deleted', revoked, filesRemoved, lateFilesRemoved };
}
