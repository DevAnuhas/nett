/**
 * Deleting an account (accountDeletion.deleteAccount, D-107) against the database and a fake
 * Storage (test/support/fake-storage.ts). Auth's Admin API is a fake whose delete runs as
 * supabase_auth_admin, the role Supabase Auth deletes users with, so every row goes the way it
 * goes in production: through the `on delete cascade` keys to auth.users. Each test owns its users.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import type { AccountDeletionPorts, DeleteAccountStep } from '../../../src/account-deletion.ts';
import type { DeleteAccountResult } from '../../../src/contracts.ts';
import type { Actor, Sql } from '../../../src/db.ts';
import { resolveAgentToken, resolveDeviceToken, sessionIsActive } from '../../../src/system.ts';
import { WORKSPACE_TABLES, WORKSPACE_UNOWNED_TABLES } from '../../../src/workspace.ts';
import { fakeStorage, STORAGE_CONFIG } from '../../support/fake-storage.ts';
import type { FakeStorage, StorageFaults } from '../../support/fake-storage.ts';
import { deleteAsAuth, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import {
  digests,
  emptyTables,
  fullOwner,
  mentionsAnywhere,
  ownerTables,
  ownerTablesWithoutCascade,
  rowsPerTable,
  unownedTables,
} from './account-kit.ts';
import type { FullOwner } from './account-kit.ts';

const NOW = new Date('2026-12-04T10:00:00+05:30');

function web(user: TestUser): Actor {
  return { type: 'web', userId: user.userId, id: 'sample-session', label: 'Sample browser' };
}

/** A statement file and a receipt photo under the owner's folder. */
function filesOf(owner: string): string[] {
  return [
    `${owner}/statements/2026/${crypto.randomUUID()}.csv`,
    `${owner}/receipts/2026/${crypto.randomUUID()}.jpg`,
  ];
}

function under(store: FakeStorage, owner: string): string[] {
  return [...store.objects].filter((p) => p.startsWith(`${owner}/`));
}

interface Recorder {
  ports: AccountDeletionPorts;
  /** Users the fake Auth was asked to delete, in order. */
  deleteCalls: string[];
  /** Steps that failed, in order. */
  stepErrors: DeleteAccountStep[];
}

type AuthDelete = (userId: string) => Promise<'deleted' | 'gone'>;

/** Auth's delete as Supabase Auth runs it: as supabase_auth_admin; 'gone' when there was no such user. */
function authDeletes(admin: Sql): AuthDelete {
  return async (userId) => ((await deleteAsAuth(admin, userId)) === 1 ? 'deleted' : 'gone');
}

/** An Auth that fails while `state.down` (an outage), then deletes as Auth does. */
function flakyAuth(admin: Sql, state: { down: boolean }): AuthDelete {
  const deletes = authDeletes(admin);
  return async (userId) => {
    if (state.down) throw new Error('auth admin delete user failed: 503');
    return deletes(userId);
  };
}

/** An Auth whose delete comes just after an upload elsewhere lands `path` in the store. */
function afterUpload(admin: Sql, store: FakeStorage, path: string): AuthDelete {
  const deletes = authDeletes(admin);
  return async (userId) => {
    store.objects.add(path); // a statement import in another tab finished its upload just now
    return deletes(userId);
  };
}

/** Where a deletion stopped, or null when it did not. */
function stoppedAt(result: DeleteAccountResult): string | null {
  return result.status === 'stopped' ? result.stoppedAt : null;
}

/** What the sweep after the account found, or 'not deleted'. */
function lateFiles(result: DeleteAccountResult): number | null | 'not deleted' {
  return result.status === 'deleted' ? result.lateFilesRemoved : 'not deleted';
}

/** Rows of the owner left in all owner tables together. */
async function totalRows(owner: string): Promise<number> {
  return Object.values(await rowsPerTable(owner)).reduce((sum, n) => sum + n, 0);
}

/** Tables whose row count changed, and by how much the activity log grew. */
function changes(before: Record<string, number>, after: Record<string, number>) {
  return {
    grew: Object.keys(after).filter((t) => after[t] !== before[t]),
    logGrewBy: (after.audit_log ?? 0) - (before.audit_log ?? 0),
  };
}

/** Ports over the fake Storage, and an Auth fake that deletes as Auth does unless `auth` says otherwise. */
function ports(admin: Sql, auth: AuthDelete = authDeletes(admin)): Recorder {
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

async function auditActions(owner: string): Promise<string[]> {
  const rows = await testSql()<{ action: string; outcome: string }[]>`
    select action, outcome from nett.audit_log where owner_id = ${owner} and action like 'account.%' order by id`;
  return rows.map((r) => `${r.action}:${r.outcome}`);
}

async function stillWorks(owner: FullOwner): Promise<{ phone: boolean; agent: boolean; session: boolean }> {
  const [phone, agent, session] = await Promise.all([
    resolveDeviceToken(testSql(), owner.device),
    resolveAgentToken(testSql(), owner.agent),
    sessionIsActive(testSql(), owner.session),
  ]);
  return { phone: phone !== null, agent: agent !== null, session };
}

describe('delete account', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<FullOwner> {
    const made = await fullOwner(label);
    users.push(made.user);
    return made;
  }

  it('every owner table goes with the auth user, and every other nett table is listed as ownerless', async () => {
    expect({
      ownerTables: await ownerTables(),
      withoutCascade: await ownerTablesWithoutCascade(),
      unowned: await unownedTables(),
    }).toStrictEqual({
      // The same list Start over classifies, so the confirmation lists and this test cannot drift.
      ownerTables: Object.keys(WORKSPACE_TABLES).toSorted(),
      withoutCascade: [],
      unowned: Object.keys(WORKSPACE_UNOWNED_TABLES).toSorted(),
    });
  });

  it('removes every row of the owner in every nett table, their files and sessions; another owner stays exactly as they were', async () => {
    const a = await owner('delete-a');
    const b = await owner('delete-b');
    const store = fakeStorage([...filesOf(a.user.userId), ...filesOf(b.user.userId)]);
    const before = {
      aEmpty: await emptyTables(a.user.userId),
      aWorks: await stillWorks(a),
      b: await digests(b.user.userId),
      bFiles: under(store, b.user.userId),
    };
    const recorder = ports(admin);
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    const left = Object.entries(await rowsPerTable(a.user.userId)).filter(([, n]) => n > 0);
    expect({
      result,
      left,
      mentions: await mentionsAnywhere(a.user.userId),
      aFiles: under(store, a.user.userId),
      aWorks: await stillWorks(a),
      deleteCalls: recorder.deleteCalls,
      stepErrors: recorder.stepErrors,
      b: await digests(b.user.userId),
      bFiles: under(store, b.user.userId),
      bWorks: await stillWorks(b),
    }).toStrictEqual({
      result: {
        status: 'deleted',
        revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        filesRemoved: 2,
        lateFilesRemoved: 0,
      },
      left: [],
      mentions: {},
      aFiles: [],
      aWorks: { phone: false, agent: false, session: false },
      deleteCalls: [a.user.userId],
      stepErrors: [],
      b: before.b,
      bFiles: before.bFiles,
      bWorks: { phone: true, agent: true, session: true },
    });
    // Not vacuous: the owner had a row in every owner table, and everything worked, before.
    expect([before.aEmpty, before.aWorks]).toStrictEqual([[], { phone: true, agent: true, session: true }]);
  });

  it('refuses the demo workspace and changes nothing but a refusal in its log', async () => {
    const demo = await owner('delete-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.user.userId}`;
    const store = fakeStorage(filesOf(demo.user.userId));
    const before = { rows: await digests(demo.user.userId), files: under(store, demo.user.userId) };
    const recorder = ports(admin);
    const outcome = await deleteAccount(testSql(), web(demo.user), recorder.ports, { now: NOW }).catch(
      codeOf,
    );
    const after = await digests(demo.user.userId);
    expect({
      outcome,
      changed: Object.keys(after).filter((t) => after[t] !== before.rows[t]),
      log: await auditActions(demo.user.userId),
      files: under(store, demo.user.userId),
      deleteCalls: recorder.deleteCalls,
      works: await stillWorks(demo),
    }).toStrictEqual({
      outcome: 'permission_denied',
      changed: ['audit_log'],
      log: ['account.delete:denied'],
      files: before.files,
      deleteCalls: [],
      works: { phone: true, agent: true, session: true },
    });
  });

  it('refuses a phone or an agent acting for the owner, and changes nothing', async () => {
    const someone = await owner('delete-not-you');
    const store = fakeStorage(filesOf(someone.user.userId));
    const before = await rowsPerTable(someone.user.userId);
    const recorder = ports(admin);
    const actors: Actor[] = [
      { type: 'device', userId: someone.user.userId, id: 'sample-device' },
      { type: 'agent_token', userId: someone.user.userId, id: 'sample-token', scope: 'read_write' },
      { type: 'oauth', userId: someone.user.userId, id: 'sample-client', scope: 'read_write' },
    ];
    const attempts = await Promise.all(
      actors.map(async (actor) =>
        deleteAccount(testSql(), actor, recorder.ports, { now: NOW }).catch(codeOf),
      ),
    );
    const after = await rowsPerTable(someone.user.userId);
    expect({
      attempts,
      // Only the three refusals were written, to the activity log.
      ...changes(before, after),
      files: under(store, someone.user.userId).length,
      deleteCalls: recorder.deleteCalls,
      works: await stillWorks(someone),
    }).toStrictEqual({
      attempts: ['permission_denied', 'permission_denied', 'permission_denied'],
      grew: ['audit_log'],
      logGrewBy: 3,
      files: 2,
      deleteCalls: [],
      works: { phone: true, agent: true, session: true },
    });
  });

  it('stops at the files when Storage fails: access is off, the account and its ledger stay, and a retry finishes', async () => {
    const a = await owner('delete-files-fail');
    const faults: StorageFaults = { failDelete: 1 };
    const store = fakeStorage(filesOf(a.user.userId), faults);
    const recorder = ports(admin);
    const stopped = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    const midway = {
      stopped,
      empty: await emptyTables(a.user.userId),
      works: await stillWorks(a),
      log: await auditActions(a.user.userId),
      files: under(store, a.user.userId).length,
      deleteCalls: [...recorder.deleteCalls],
      stepErrors: [...recorder.stepErrors],
    };
    vi.unstubAllGlobals();
    const healthy = fakeStorage([...store.objects]);
    const finished = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    expect({
      midway,
      finished,
      left: await totalRows(a.user.userId),
      files: under(healthy, a.user.userId),
    }).toStrictEqual({
      midway: {
        stopped: {
          status: 'stopped',
          stoppedAt: 'files',
          revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        },
        // Every table still has the owner's rows (the push tokens excepted: they were deleted).
        empty: ['apns_tokens', 'push_subscriptions'],
        works: { phone: false, agent: false, session: true },
        log: ['account.delete:ok', 'account.delete_stopped:error'],
        files: 2,
        deleteCalls: [],
        stepErrors: ['files'],
      },
      finished: {
        status: 'deleted',
        // Already revoked by the first call: nothing left to switch off.
        revoked: { devices: 0, agentTokens: 0, oauthGrants: 0, pushSubscriptions: 0, apnsTokens: 0 },
        filesRemoved: 2,
        lateFilesRemoved: 0,
      },
      left: 0,
      files: [],
    });
  });

  it('stops at the account when Auth fails: files are gone, the account and its ledger stay, and a retry finishes', async () => {
    const a = await owner('delete-auth-fail');
    const store = fakeStorage(filesOf(a.user.userId));
    const auth = { down: true };
    const recorder = ports(admin, flakyAuth(admin, auth));
    const stopped = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    const midway = {
      stopped,
      empty: await emptyTables(a.user.userId),
      works: await stillWorks(a),
      log: await auditActions(a.user.userId),
      files: under(store, a.user.userId),
      stepErrors: [...recorder.stepErrors],
    };
    auth.down = false;
    const finished = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    expect({
      midway,
      finished: finished.status,
      left: await totalRows(a.user.userId),
      deleteCalls: recorder.deleteCalls,
    }).toStrictEqual({
      midway: {
        stopped: {
          status: 'stopped',
          stoppedAt: 'account',
          revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
          filesRemoved: 2,
        },
        empty: ['apns_tokens', 'push_subscriptions'],
        works: { phone: false, agent: false, session: true },
        log: ['account.delete:ok', 'account.delete_stopped:error'],
        files: [],
        stepErrors: ['account'],
      },
      finished: 'deleted',
      left: 0,
      deleteCalls: [a.user.userId, a.user.userId],
    });
  });

  it('never reports deleted while the profile is still there, whatever Auth answered', async () => {
    const a = await owner('delete-auth-lies');
    fakeStorage(filesOf(a.user.userId));
    const recorder = ports(admin, async () => 'deleted');
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    expect({
      status: result.status,
      stoppedAt: stoppedAt(result),
      empty: await emptyTables(a.user.userId),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({
      status: 'stopped',
      stoppedAt: 'account',
      empty: ['apns_tokens', 'push_subscriptions'],
      stepErrors: ['account'],
    });
  });

  it('sweeps the files again after the account goes: an upload that landed meanwhile goes too', async () => {
    const a = await owner('delete-late-upload');
    const store = fakeStorage(filesOf(a.user.userId));
    const late = `${a.user.userId}/statements/2026/${crypto.randomUUID()}.csv`;
    const recorder = ports(admin, afterUpload(admin, store, late));
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    expect([result, under(store, a.user.userId)]).toStrictEqual([
      {
        status: 'deleted',
        revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        filesRemoved: 2,
        lateFilesRemoved: 1,
      },
      [],
    ]);
  });

  it('still reports the account deleted when the sweep after it fails, and says files may be left', async () => {
    const a = await owner('delete-late-fail');
    // The first delete call (the files before the account) works; the sweep's delete fails.
    const store = fakeStorage(filesOf(a.user.userId), { failDelete: 2 });
    const late = `${a.user.userId}/receipts/2026/${crypto.randomUUID()}.jpg`;
    const recorder = ports(admin, afterUpload(admin, store, late));
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, { now: NOW });
    expect({
      status: result.status,
      late: lateFiles(result),
      left: await totalRows(a.user.userId),
      files: under(store, a.user.userId),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({ status: 'deleted', late: null, left: 0, files: [late], stepErrors: ['late_files'] });
  });
});
