/**
 * Deleting an account for good (docs/DECISIONS.md D-107): the web's Settings › Delete account and,
 * later, the iPhone app's API call this one use-case. It runs across the database, Storage and
 * Auth, so it is not one transaction; the steps are ordered so that a stop anywhere leaves an
 * account the person can still sign in to, with nothing new arriving, and calling it again
 * finishes the job:
 *
 * 1. **Switch off every way in but the session** (one transaction as the owner, audited
 *    `account.delete`): refuse anyone but the person, a confirmation that is not the typed phrase,
 *    and the demo workspace; revoke phones (SMS ingest tokens), agent tokens and OAuth grants,
 *    delete web push subscriptions and iPhone push tokens. From here no SMS, agent or app can add
 *    data, and no alert goes out. A failure here throws and changes nothing, unless the account was
 *    already gone (another tab's deletion won the race): then `already_deleted`.
 * 2. **Remove the stored files** under `<userId>/` (statements, receipt photos), through the Storage
 *    API with the secret key. Before the account goes, so a failure leaves the account signed-in-able
 *    and a retry removes the rest: never files nobody can reach or ask about.
 * 3. **Queue what the account leaves at vendors** (D-155, D-180, D-186): a `revenuecat_customer`
 *    follow-up holding the lowercase user id, and an `apple_token` follow-up for every Sign in with
 *    Apple refresh token kept for the person (sealed, with its client id), on the system path, before
 *    the account goes (after it, nothing is left to say it existed). The hourly jobs delete the
 *    RevenueCat customer and revoke the Apple tokens once the auth user is confirmed gone. A queue
 *    that fails stops the deletion here, with the account still there.
 *    **Delete the auth user** through the Auth Admin API (the system path). Postgres cascades every
 *    row that references it in one transaction: sessions, identities, passkeys, and every `nett` table
 *    (all `on delete cascade`), the owner's own activity log included. Every session ends here, so
 *    every browser is signed out (the session check, ARCHITECTURE.md §8.1); the adapter clears its
 *    own cookies or keychain. Auth's answer is not the last word: whether the auth user still
 *    exists is then checked on the system path, because an answer can be lost after Auth committed
 *    (a timeout on the way back). Gone is deleted, there is stopped, and a check that cannot be
 *    made in time is `unconfirmed`, never "still here" (unless Auth itself answered success, which
 *    then stands).
 * 4. **Clean up after the account**, once it is gone: purge Supabase Auth's own audit log of the
 *    person (their id, email and IP address, which nothing cascades), then sweep the files once
 *    more (an upload started before step 3, such as a statement import in another tab, can land
 *    after step 2). Best effort: the account is already gone.
 *
 * Every database step waits for a connection at most `acquireTimeoutMs`, and every call to Storage or
 * Auth answers within `stepTimeoutMs` (its request is cancelled at the deadline), so a busy pool or
 * a silent connection is an answer (nothing changed, stopped, or unconfirmed), never a hang. A
 * timeout is a lost answer: Auth may have deleted the user, so the existence check decides. A stop after step 1 is reported
 * (`status: 'stopped'` or `'unconfirmed'`), audited as `account.delete_stopped` while the account
 * is known to exist, and handed to `onStepError` for the adapter's log; it is never thrown, so the
 * adapter can say exactly what happened.
 */
import { DELETE_ACCOUNT_PHRASE, isDeleteAccountConfirmation } from '@nett/core/typed-phrase.ts';
import type { Actor, Ctx, Sql } from './db.ts';
import { audit, audited, maybeOne, one, withinDeadline } from './db.ts';
import { withinTime } from './deadline.ts';
import type { DeleteAccountResult, RevokedAccess } from './contracts.ts';
import { NettError } from './errors.ts';
import type { AuthAdmin } from './platform/auth-admin.ts';
import { removeOwnerObjects } from './platform/demo-storage.ts';
import type { StorageConfig } from './platform/demo-storage.ts';
import {
  authUserExists,
  purgeAuthAuditLog,
  queueAppleTokenFollowups,
  queueDeletionFollowup,
} from './system.ts';
import { WORKSPACE_TABLES } from './workspace.ts';

/**
 * A step after the first that failed: the files, the account, the check whether the account is
 * gone, Auth's audit log, or the sweep after the account. The last three can concern an account
 * that is already gone: the adapter's log then names the owner id, so an operator can finish.
 */
export type DeleteAccountStep = 'files' | 'followups' | 'account' | 'confirm' | 'auth_log' | 'late_files';

export interface AccountDeletionPorts {
  /** Storage REST settings with the project's secret key: the owner's files under `<userId>/`. */
  storage: StorageConfig;
  /** The Auth Admin API (secret key): deletes the auth user. */
  authAdmin: Pick<AuthAdmin, 'deleteUser'>;
  /** Where a failed step's error goes (the adapter's server log). Never shown to the person. */
  onStepError: (step: DeleteAccountStep, error: unknown) => void;
}

/** One deletion as the person asked for it, and how long it may wait on the database. */
export interface DeleteAccountRequest {
  /**
   * What the person typed to confirm. Anything but "delete my account" (case and spacing forgiven,
   * by the sheet's own rule) is refused before anything changes.
   */
  confirmation: unknown;
  /** Request clock for the revocations (tests inject it). */
  now?: Date;
  /**
   * How long each database step waits for a free connection: the first step's transaction, the
   * check whether the account is gone, the purge, the stop's audit row. Required, so no caller can
   * leave the deletion hanging on a busy pool.
   */
  acquireTimeoutMs: number;
  /**
   * How long each call to Storage or Auth may take: removing the files, deleting the auth user, the
   * sweep after it. At the deadline its requests are cancelled and the step counts as failed (Auth's
   * as a lost answer). Required, so no caller can leave the deletion hanging on a silent connection.
   */
  stepTimeoutMs: number;
}

/** A call to Storage or Auth that did not answer within the request's `stepTimeoutMs`. */
export class StepTimeoutError extends Error {
  override name = 'StepTimeoutError';

  constructor(step: DeleteAccountStep, ms: number) {
    super(`${step}: no answer within ${ms} ms`);
  }
}

/** Whether the auth user is still there, as far as can be told in time. */
type AccountState = 'present' | 'gone' | 'unknown';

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

/**
 * Step 1: every way in but the session, switched off. Counts only what this call changed. The
 * typed phrase is checked here, by the same rule as the sheet, so a screen that sends anything else
 * is refused (and the refusal logged), whichever app it is.
 */
async function revokeAccess(ctx: Ctx, confirmation: unknown): Promise<RevokedAccess> {
  if (!MAY_DELETE.has(ctx.actor.type)) {
    throw new NettError('permission_denied', 'Only you can delete your account, signed in to Nett');
  }
  if (!isDeleteAccountConfirmation(confirmation)) {
    throw new NettError('invalid_input', `Type ${DELETE_ACCOUNT_PHRASE} to confirm.`);
  }
  await assertNotDemo(ctx);
  await ctx.tx`select nett.lock_access_revocation()`;
  const devices = await ctx.tx`
    update nett.devices set revoked_at = ${ctx.now} where revoked_at is null returning id`;
  const agentTokens = await ctx.tx`
    update nett.agent_tokens set revoked_at = ${ctx.now} where revoked_at is null returning id`;
  const oauthGrants = await ctx.tx`
    update nett.oauth_grants set revoked_at = ${ctx.now} where revoked_at is null returning id`;
  const pushSubscriptions = await ctx.tx`delete from nett.push_subscriptions returning id`;
  const apnsTokens = one(
    await ctx.tx<{ revoked: number }[]>`
    select nett.revoke_owner_apns_tokens() as revoked`,
  );
  return {
    devices: devices.count,
    agentTokens: agentTokens.count,
    oauthGrants: oauthGrants.count,
    pushSubscriptions: pushSubscriptions.count,
    apnsTokens: apnsTokens.revoked,
  };
}

/**
 * Whether the auth user still exists, asked on the system path within the deadline. A database
 * that cannot answer in time (a busy pool, an outage) is unknown, never gone or present.
 */
async function accountState(
  sql: Sql,
  userId: string,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<AccountState> {
  try {
    const present = await withinDeadline(
      async (signal) => authUserExists(sql, userId, { signal }),
      opts.acquireTimeoutMs,
    );
    return present ? 'present' : 'gone';
  } catch (error) {
    ports.onStepError('confirm', error);
    return 'unknown';
  }
}

/** The stop, in the owner's activity log (best effort: the log is theirs and still exists). */
async function auditStopped(
  sql: Sql,
  actor: Actor,
  stoppedAt: 'files' | 'account',
  opts: DeleteAccountRequest,
): Promise<void> {
  await audit(
    sql,
    actor,
    { action: 'account.delete_stopped', outcome: 'error', detail: { stoppedAt } },
    { acquireTimeoutMs: opts.acquireTimeoutMs },
  ).catch(() => null);
}

/**
 * Removes the owner's stored files within the step's deadline: how many Storage removed, or null
 * when it failed or did not answer in time (reported).
 */
async function removeFiles(
  ports: AccountDeletionPorts,
  userId: string,
  step: 'files' | 'late_files',
  opts: DeleteAccountRequest,
): Promise<number | null> {
  try {
    return await withinTime(
      async (signal) => removeOwnerObjects(ports.storage, userId, { signal }),
      opts.stepTimeoutMs,
      () => new StepTimeoutError(step, opts.stepTimeoutMs),
    );
  } catch (error) {
    ports.onStepError(step, error);
    return null;
  }
}

/** Purges Auth's audit log of the gone user: how many entries went, or null when it failed (reported). */
async function purgeAuthLog(
  sql: Sql,
  userId: string,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<number | null> {
  try {
    return await withinDeadline(
      async (signal) => purgeAuthAuditLog(sql, userId, { signal }),
      opts.acquireTimeoutMs,
    );
  } catch (error) {
    ports.onStepError('auth_log', error);
    return null;
  }
}

/** Step 4, once the account is gone: Auth's audit log, then the files that landed meanwhile. */
async function afterAccountGone(
  sql: Sql,
  userId: string,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<{ lateFilesRemoved: number | null; authLogRemoved: number | null }> {
  const authLogRemoved = await purgeAuthLog(sql, userId, ports, opts);
  const lateFilesRemoved = await removeFiles(ports, userId, 'late_files', opts);
  return { lateFilesRemoved, authLogRemoved };
}

/**
 * Before step 3: queues the RevenueCat customer's deletion (D-155) and every kept Apple token's
 * revocation (D-186), within the database deadline. False when either failed or did not answer in
 * time (reported): the account must then stay, so nothing is ever left without a way to clean it up.
 * The Apple tokens themselves stay until step 3's cascade, so a stop here leaves them for a retry.
 */
async function queueFollowups(
  sql: Sql,
  userId: string,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<boolean> {
  try {
    const now = opts.now ?? new Date();
    await withinDeadline(async (signal) => {
      await queueDeletionFollowup(sql, { kind: 'revenuecat_customer', subject: userId.toLowerCase() }, now, {
        signal,
      });
      await queueAppleTokenFollowups(sql, userId, now, { signal });
    }, opts.acquireTimeoutMs);
    return true;
  } catch (error) {
    ports.onStepError('followups', error);
    return false;
  }
}

/**
 * Step 3: asks Auth to delete the user, then checks. Auth's success with a check that cannot be
 * made stands as gone; a failed or lost answer with a check that cannot be made is unknown.
 */
async function deleteAuthUser(
  sql: Sql,
  actor: Actor,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<AccountState> {
  let authAnswered = true;
  try {
    await withinTime(
      async (signal) => ports.authAdmin.deleteUser(actor.userId, { signal }),
      opts.stepTimeoutMs,
      () => new StepTimeoutError('account', opts.stepTimeoutMs),
    );
  } catch (error) {
    ports.onStepError('account', error);
    authAnswered = false;
  }
  const state = await accountState(sql, actor.userId, ports, opts);
  if (state === 'present' && authAnswered) {
    ports.onStepError('account', new Error('Auth said the user is deleted, but it is still there'));
  }
  if (state === 'unknown' && authAnswered) return 'gone';
  return state;
}

/** What step 1 ends in: what it switched off, or the clean-up after a deletion that won the race. */
type FirstStep = { revoked: RevokedAccess } | Extract<DeleteAccountResult, { status: 'already_deleted' }>;

/**
 * Step 1, in one audited transaction as the owner. A refusal throws. So does any other failure,
 * unless the account turns out to be gone already (the step's activity-log row has no account to
 * belong to): another deletion won the race, and this one finishes its clean-up.
 */
async function switchOffAccess(
  sql: Sql,
  actor: Actor,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<FirstStep> {
  try {
    const revoked = await audited<RevokedAccess>(
      sql,
      actor,
      {
        action: 'account.delete',
        now: opts.now,
        acquireTimeoutMs: opts.acquireTimeoutMs,
        resultDetail: (r) => ({ revoked: r }),
      },
      async (ctx) => revokeAccess(ctx, opts.confirmation),
    );
    return { revoked };
  } catch (error) {
    if (error instanceof NettError) throw error;
    if ((await accountState(sql, actor.userId, ports, opts)) !== 'gone') throw error;
    return { status: 'already_deleted', ...(await afterAccountGone(sql, actor.userId, ports, opts)) };
  }
}

/**
 * Deletes the actor's account: see the module comment for the order and what a stop leaves.
 * Throws only from step 1 (nothing changed then): `permission_denied` for the demo workspace or an
 * actor that is not the person, `invalid_input` for a confirmation that is not the typed phrase, or
 * the database's own error.
 */
export async function deleteAccount(
  sql: Sql,
  actor: Actor,
  ports: AccountDeletionPorts,
  opts: DeleteAccountRequest,
): Promise<DeleteAccountResult> {
  const first = await switchOffAccess(sql, actor, ports, opts);
  if (!('revoked' in first)) return first;
  const { revoked } = first;

  const filesRemoved = await removeFiles(ports, actor.userId, 'files', opts);
  if (filesRemoved === null) {
    await auditStopped(sql, actor, 'files', opts);
    return { status: 'stopped', stoppedAt: 'files', revoked };
  }

  if (!(await queueFollowups(sql, actor.userId, ports, opts))) {
    await auditStopped(sql, actor, 'account', opts);
    return { status: 'stopped', stoppedAt: 'account', revoked, filesRemoved };
  }

  const account = await deleteAuthUser(sql, actor, ports, opts);
  if (account === 'present') {
    await auditStopped(sql, actor, 'account', opts);
    return { status: 'stopped', stoppedAt: 'account', revoked, filesRemoved };
  }
  if (account === 'unknown') return { status: 'unconfirmed', revoked, filesRemoved };

  return {
    status: 'deleted',
    revoked,
    filesRemoved,
    ...(await afterAccountGone(sql, actor.userId, ports, opts)),
  };
}
