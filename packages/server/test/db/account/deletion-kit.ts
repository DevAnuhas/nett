/**
 * What the deletion tests share (delete-account.test.ts, delete-account-states.test.ts): the call as
 * the web makes it, ports over the fake Storage and an Auth fake that deletes as Supabase Auth does
 * (auth-audit-kit.ts deleteAsGoTrue), and the looks the tests take afterwards. No state: every
 * helper builds what it returns.
 */
import type {
  AccountDeletionPorts,
  DeleteAccountRequest,
  DeleteAccountStep,
} from '../../../src/account-deletion.ts';
import type { DeleteAccountResult } from '../../../src/contracts.ts';
import type { Actor, Sql } from '../../../src/db.ts';
import { resolveAgentToken, resolveDeviceToken, signInSessionIsActive } from '../../../src/system.ts';
import { DELETE_ACCOUNT_PHRASE } from '@nett/core/typed-phrase.ts';
import { STORAGE_CONFIG } from '../../support/fake-storage.ts';
import type { FakeStorage } from '../../support/fake-storage.ts';
import { testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { rowsPerTable } from './account-kit.ts';
import type { FullOwner } from './account-kit.ts';
import { deleteAsGoTrue } from './auth-audit-kit.ts';

export const NOW = new Date('2026-12-04T10:00:00+05:30');

/**
 * The deletion as the web asks for it: the typed phrase, the clock, a deadline on every database
 * step (the web passes its write pool's; generous here, so only a held pool meets it), and one on
 * every call to Storage or Auth (the fakes answer in milliseconds, so only one that never answers
 * meets it).
 */
export function asked(overrides: Partial<DeleteAccountRequest> = {}): DeleteAccountRequest {
  return {
    confirmation: DELETE_ACCOUNT_PHRASE,
    now: NOW,
    acquireTimeoutMs: 10_000,
    stepTimeoutMs: 2000,
    ...overrides,
  };
}

export function web(user: TestUser): Actor {
  return { type: 'web', userId: user.userId, id: 'sample-session', label: 'Sample browser' };
}

/** A statement file and a receipt photo under the owner's folder. */
export function filesOf(owner: string): string[] {
  return [
    `${owner}/statements/2026/${crypto.randomUUID()}.csv`,
    `${owner}/receipts/2026/${crypto.randomUUID()}.jpg`,
  ];
}

export function under(store: FakeStorage, owner: string): string[] {
  return [...store.objects].filter((p) => p.startsWith(`${owner}/`));
}

export interface Recorder {
  ports: AccountDeletionPorts;
  /** Users the fake Auth was asked to delete, in order. */
  deleteCalls: string[];
  /** Steps that failed, in order. */
  stepErrors: DeleteAccountStep[];
}

export type AuthDelete = (userId: string) => Promise<void>;

/**
 * Auth's delete as Supabase Auth runs it (deleteAsGoTrue). Like the real client, it resolves
 * whether the user was deleted now or was already gone (`user_not_found`).
 */
export function authDeletes(admin: Sql): AuthDelete {
  return async (userId) => {
    await deleteAsGoTrue(admin, userId);
  };
}

/** An Auth that fails while `state.down` (an outage), then deletes as Auth does. */
export function flakyAuth(admin: Sql, state: { down: boolean }): AuthDelete {
  const deletes = authDeletes(admin);
  return async (userId) => {
    if (state.down) throw new Error('auth admin delete user failed: 503');
    return deletes(userId);
  };
}

/** An Auth whose delete comes just after an upload elsewhere lands `path` in the store. */
export function afterUpload(admin: Sql, store: FakeStorage, path: string): AuthDelete {
  const deletes = authDeletes(admin);
  return async (userId) => {
    store.objects.add(path); // a statement import in another tab finished its upload just now
    return deletes(userId);
  };
}

/** Where a deletion stopped, or null when it did not. */
export function stoppedAt(result: DeleteAccountResult): string | null {
  return result.status === 'stopped' ? result.stoppedAt : null;
}

/** What the sweep after the account found, or 'not deleted'. */
export function lateFiles(result: DeleteAccountResult): number | null | 'not deleted' {
  return result.status === 'deleted' || result.status === 'already_deleted'
    ? result.lateFilesRemoved
    : 'not deleted';
}

/** What the purge of Auth's audit log removed, or 'not deleted'. */
export function authLog(result: DeleteAccountResult): number | null | 'not deleted' {
  return result.status === 'deleted' || result.status === 'already_deleted'
    ? result.authLogRemoved
    : 'not deleted';
}

/** Whether the auth user is still there (the test's own look, as postgres). */
export async function authUserLeft(owner: string): Promise<number> {
  const rows = await testSql()`select 1 from auth.users where id = ${owner}`;
  return rows.length;
}

/** A promise and the function that settles it. */
export function gate(): { opened: Promise<void>; open: () => void } {
  const out: { open?: () => void } = {};
  // oxlint-disable-next-line promise/avoid-new -- a gate the test opens by hand
  const opened = new Promise<void>((resolve) => {
    out.open = resolve;
  });
  return {
    opened,
    open: () => {
      out.open?.();
    },
  };
}

/**
 * Takes the only connection of `pool` until `release`, as a burst of other requests would: whatever
 * the deletion asks of that pool afterwards waits for its deadline.
 */
export async function holdPool(pool: Sql): Promise<{ release: () => Promise<void> }> {
  const held = gate();
  const taken = gate();
  const holding = pool.begin(async (tx) => {
    await tx`select 1`;
    taken.open();
    await held.opened;
  });
  await taken.opened;
  return {
    release: async () => {
      held.open();
      await holding;
    },
  };
}

/** Rows of the owner left in all owner tables together. */
export async function totalRows(owner: string): Promise<number> {
  return Object.values(await rowsPerTable(owner)).reduce((sum, n) => sum + n, 0);
}

/** Tables whose row count changed, and by how much the activity log grew. */
export function changes(
  before: Record<string, number>,
  after: Record<string, number>,
): { grew: string[]; logGrewBy: number } {
  return {
    grew: Object.keys(after).filter((t) => after[t] !== before[t]),
    logGrewBy: (after.audit_log ?? 0) - (before.audit_log ?? 0),
  };
}

/** Ports over the fake Storage, and an Auth fake that deletes as Auth does unless `auth` says otherwise. */
export function ports(admin: Sql, auth: AuthDelete = authDeletes(admin)): Recorder {
  const deleteCalls: string[] = [];
  const stepErrors: DeleteAccountStep[] = [];
  return {
    deleteCalls,
    stepErrors,
    ports: {
      storage: STORAGE_CONFIG,
      authAdmin: {
        deleteUser: async (userId) => {
          deleteCalls.push(userId);
          return auth(userId);
        },
      },
      onStepError: (step) => {
        stepErrors.push(step);
      },
    },
  };
}

export async function auditActions(owner: string): Promise<string[]> {
  const rows = await testSql()<{ action: string; outcome: string }[]>`
    select action, outcome from nett.audit_log where owner_id = ${owner} and action like 'account.%' order by id`;
  return rows.map((r) => `${r.action}:${r.outcome}`);
}

export async function stillWorks(
  owner: FullOwner,
): Promise<{ phone: boolean; agent: boolean; session: boolean }> {
  const [phone, agent, session] = await Promise.all([
    resolveDeviceToken(testSql(), owner.device),
    resolveAgentToken(testSql(), owner.agent),
    signInSessionIsActive(testSql(), { userId: owner.user.userId, sessionId: owner.session }),
  ]);
  return { phone: phone !== null, agent: agent !== null, session };
}
