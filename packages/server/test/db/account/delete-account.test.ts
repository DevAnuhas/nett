/**
 * Deleting an account (accountDeletion.deleteAccount, D-107) against the database and a fake
 * Storage (test/support/fake-storage.ts). Auth's Admin API is a fake whose delete runs as
 * supabase_auth_admin, the role Supabase Auth deletes users with, and writes GoTrue's `user_deleted`
 * audit entry in the same transaction (auth-audit-kit.ts), so every row goes the way it goes in
 * production: through the `on delete cascade` keys to auth.users. Each test owns its users. How a
 * deletion ends when Auth's answer is lost, the pool is busy or two deletions race:
 * delete-account-states.test.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import type { Actor, Sql } from '../../../src/db.ts';
import { WORKSPACE_TABLES, WORKSPACE_UNOWNED_TABLES } from '../../../src/workspace.ts';
import { fakeStorage } from '../../support/fake-storage.ts';
import type { StorageFaults } from '../../support/fake-storage.ts';
import { deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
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
import {
  authAuditLeft,
  authAuditMentions,
  forgetAuthAudit,
  ownEvent,
  recordAuthAudit,
} from './auth-audit-kit.ts';
import {
  afterUpload,
  asked,
  auditActions,
  changes,
  filesOf,
  flakyAuth,
  lateFiles,
  ports,
  stillWorks,
  stoppedAt,
  totalRows,
  under,
  web,
} from './deletion-kit.ts';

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
    await forgetAuthAudit(users);
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<FullOwner> {
    const made = await fullOwner(label);
    users.push(made.user);
    return made;
  }

  it('every owner table goes with the auth user, and every other `nett` table is listed as ownerless', async () => {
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

  it('removes every row of the owner in every `nett` table, their files, sessions and Auth’s audit trail; another owner stays exactly as they were', async () => {
    const a = await owner('delete-a');
    const b = await owner('delete-b');
    const store = fakeStorage([...filesOf(a.user.userId), ...filesOf(b.user.userId)]);
    await recordAuthAudit(ownEvent(a.user, 'login'));
    await recordAuthAudit(ownEvent(a.user, 'logout'));
    const bAudit = [await recordAuthAudit(ownEvent(b.user, 'login'))];
    const before = {
      aEmpty: await emptyTables(a.user.userId),
      aWorks: await stillWorks(a),
      aAudit: await authAuditMentions(a.user),
      b: await digests(b.user.userId),
      bFiles: under(store, b.user.userId),
    };
    const recorder = ports(admin);
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    const left = Object.entries(await rowsPerTable(a.user.userId)).filter(([, n]) => n > 0);
    expect({
      result,
      left,
      mentions: await mentionsAnywhere(a.user.userId),
      aFiles: under(store, a.user.userId),
      aWorks: await stillWorks(a),
      aAudit: await authAuditMentions(a.user),
      deleteCalls: recorder.deleteCalls,
      stepErrors: recorder.stepErrors,
      b: await digests(b.user.userId),
      bFiles: under(store, b.user.userId),
      bWorks: await stillWorks(b),
      bAudit: await authAuditLeft(bAudit),
    }).toStrictEqual({
      result: {
        status: 'deleted',
        revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        filesRemoved: 2,
        lateFilesRemoved: 0,
        // The two sign-in events, and the `user_deleted` entry Auth wrote while deleting.
        authLogRemoved: 3,
      },
      left: [],
      // Only the follow-ups, until the hourly jobs clean up and remove them (D-155, D-180, D-186):
      // the RevenueCat customer (the id and nothing else) and the sealed Apple token (the id, its
      // client id and the envelope).
      mentions: { deletion_followups: 2 },
      aFiles: [],
      aWorks: { phone: false, agent: false, session: false },
      aAudit: 0,
      deleteCalls: [a.user.userId],
      stepErrors: [],
      b: before.b,
      bFiles: before.bFiles,
      bWorks: { phone: true, agent: true, session: true },
      bAudit,
    });
    // Not vacuous: the owner had a row in every owner table, their trail in Auth, and everything worked, before.
    expect([before.aEmpty, before.aWorks, before.aAudit]).toStrictEqual([
      [],
      { phone: true, agent: true, session: true },
      2,
    ]);
  });

  it('refuses the demo workspace and changes nothing but a refusal in its log', async () => {
    const demo = await owner('delete-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.user.userId}`;
    const store = fakeStorage(filesOf(demo.user.userId));
    const before = { rows: await digests(demo.user.userId), files: under(store, demo.user.userId) };
    const recorder = ports(admin);
    const outcome = await deleteAccount(testSql(), web(demo.user), recorder.ports, asked()).catch(codeOf);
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
      actors.map(async (actor) => deleteAccount(testSql(), actor, recorder.ports, asked()).catch(codeOf)),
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
    const stopped = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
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
    const finished = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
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
        authLogRemoved: 1,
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
    const stopped = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    const midway = {
      stopped,
      empty: await emptyTables(a.user.userId),
      works: await stillWorks(a),
      log: await auditActions(a.user.userId),
      files: under(store, a.user.userId),
      stepErrors: [...recorder.stepErrors],
    };
    auth.down = false;
    const finished = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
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

  it('never reports deleted while the account is still there, whatever Auth answered', async () => {
    const a = await owner('delete-auth-lies');
    fakeStorage(filesOf(a.user.userId));
    const entry = await recordAuthAudit(ownEvent(a.user, 'login'));
    const recorder = ports(admin, async () => {
      // Auth answers success, and deletes nothing.
    });
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    expect({
      status: result.status,
      stoppedAt: stoppedAt(result),
      empty: await emptyTables(a.user.userId),
      log: await auditActions(a.user.userId),
      authAudit: await authAuditLeft([entry]),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({
      status: 'stopped',
      stoppedAt: 'account',
      empty: ['apns_tokens', 'push_subscriptions'],
      log: ['account.delete:ok', 'account.delete_stopped:error'],
      // A live account's trail in Auth is never purged.
      authAudit: [entry],
      stepErrors: ['account'],
    });
  });

  it('sweeps the files again after the account goes: an upload that landed meanwhile goes too', async () => {
    const a = await owner('delete-late-upload');
    const store = fakeStorage(filesOf(a.user.userId));
    const late = `${a.user.userId}/statements/2026/${crypto.randomUUID()}.csv`;
    const recorder = ports(admin, afterUpload(admin, store, late));
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    expect([result, under(store, a.user.userId)]).toStrictEqual([
      {
        status: 'deleted',
        revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        filesRemoved: 2,
        lateFilesRemoved: 1,
        authLogRemoved: 1,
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
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    expect({
      status: result.status,
      late: lateFiles(result),
      left: await totalRows(a.user.userId),
      files: under(store, a.user.userId),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({ status: 'deleted', late: null, left: 0, files: [late], stepErrors: ['late_files'] });
  });
});
