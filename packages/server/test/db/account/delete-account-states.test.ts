/**
 * How deleting an account (D-107) ends when something goes wrong or two deletions race, against
 * the database: Auth's answer lost, the check whether the account is gone made in time or not, a
 * deletion that another one beat to it, and the typed phrase checked by the use-case itself. Fakes
 * as in delete-account.test.ts. Each test owns its users.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import { createDb } from '../../../src/db.ts';
import type { Sql } from '../../../src/db.ts';
import { fakeStorage } from '../../support/fake-storage.ts';
import { deleteTestUsers, supabaseAdminSql, TEST_DATABASE_URL, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';

import { fullOwner, rowsPerTable } from './account-kit.ts';
import type { FullOwner } from './account-kit.ts';
import {
  authAuditMentions,
  deleteAsGoTrue,
  forgetAuthAudit,
  ownEvent,
  recordAuthAudit,
} from './auth-audit-kit.ts';
import {
  afterUpload,
  asked,
  auditActions,
  authDeletes,
  authLog,
  authUserLeft,
  changes,
  filesOf,
  holdPool,
  lateFiles,
  ports,
  stillWorks,
  totalRows,
  under,
  web,
} from './deletion-kit.ts';

/** A Storage delete hook that answers every call but the `nth`, which never comes back. */
function silentAt(nth: number): () => Promise<void> {
  const seen = { calls: 0 };
  return async () => {
    seen.calls += 1;
    if (seen.calls === nth) await never();
  };
}

/** A call whose answer never comes back: it never settles. */
async function never(): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- a call that never answers is the point
  await new Promise<void>(() => {
    // Never settles.
  });
}

describe('delete account: how it ends when something goes wrong or races', () => {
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

  it('refuses a call without the typed phrase before anything changes, and logs the refusal', async () => {
    const a = await owner('delete-no-phrase');
    const store = fakeStorage(filesOf(a.user.userId));
    const before = await rowsPerTable(a.user.userId);
    const recorder = ports(admin);
    const sent: unknown[] = ['start over', '', 'delete my', null, 42];
    const outcomes = await Promise.all(
      sent.map(async (typed) =>
        deleteAccount(testSql(), web(a.user), recorder.ports, asked({ confirmation: typed })).catch(codeOf),
      ),
    );
    const after = await rowsPerTable(a.user.userId);
    expect({
      outcomes,
      ...changes(before, after),
      log: await auditActions(a.user.userId),
      files: under(store, a.user.userId).length,
      deleteCalls: recorder.deleteCalls,
      works: await stillWorks(a),
    }).toStrictEqual({
      outcomes: sent.map(() => 'invalid_input'),
      grew: ['audit_log'],
      logGrewBy: sent.length,
      log: sent.map(() => 'account.delete:error'),
      files: 2,
      deleteCalls: [],
      works: { phone: true, agent: true, session: true },
    });
  });

  it('accepts the phrase as the sheet does: any case, outer and repeated spaces', async () => {
    const a = await owner('delete-phrase-case');
    fakeStorage(filesOf(a.user.userId));
    const result = await deleteAccount(
      testSql(),
      web(a.user),
      ports(admin).ports,
      asked({ confirmation: '  Delete  My account ' }),
    );
    expect([result.status, await authUserLeft(a.user.userId)]).toStrictEqual(['deleted', 0]);
  });

  it('reports deleted, sweeps late uploads and purges Auth’s trail when Auth deleted the user but its answer was lost', async () => {
    const a = await owner('delete-lost-answer');
    const store = fakeStorage(filesOf(a.user.userId));
    await recordAuthAudit(ownEvent(a.user, 'login'));
    const late = `${a.user.userId}/receipts/2026/${crypto.randomUUID()}.jpg`;
    const deletes = authDeletes(admin);
    const recorder = ports(admin, async (userId) => {
      store.objects.add(late); // an import in another tab lands while Auth works
      await deletes(userId); // Auth commits the delete...
      throw new Error('auth admin delete user failed: 504'); // ...and the answer is lost on the way back
    });
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    expect({
      result,
      authUserLeft: await authUserLeft(a.user.userId),
      rowsLeft: await totalRows(a.user.userId),
      files: under(store, a.user.userId),
      authAudit: await authAuditMentions(a.user),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({
      result: {
        status: 'deleted',
        revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        filesRemoved: 2,
        lateFilesRemoved: 1,
        authLogRemoved: 2,
      },
      authUserLeft: 0,
      rowsLeft: 0,
      files: [],
      authAudit: 0,
      stepErrors: ['account'],
    });
  });

  it('says unconfirmed, never “still here”, when Auth’s answer is lost and the check cannot be made in time', async () => {
    const a = await owner('delete-unconfirmed');
    fakeStorage(filesOf(a.user.userId));
    const pool = createDb(TEST_DATABASE_URL, { max: 1 });
    const held: { release?: () => Promise<void> } = {};
    try {
      const deletes = authDeletes(admin);
      const recorder = ports(admin, async (userId) => {
        await deletes(userId);
        // A burst of other requests takes the pool just as the answer is lost.
        const hold = await holdPool(pool);
        held.release = hold.release;
        throw new Error('auth admin delete user failed: 504');
      });
      const result = await deleteAccount(pool, web(a.user), recorder.ports, asked({ acquireTimeoutMs: 200 }));
      await held.release?.();
      expect({
        result,
        // The account really is gone: only the confirmation could not be made.
        authUserLeft: await authUserLeft(a.user.userId),
        stepErrors: recorder.stepErrors,
      }).toStrictEqual({
        result: {
          status: 'unconfirmed',
          revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
          filesRemoved: 2,
        },
        authUserLeft: 0,
        stepErrors: ['account', 'confirm'],
      });
    } finally {
      await held.release?.();
      await pool.end({ timeout: 5 });
    }
  });

  it('takes Auth’s success as deleted when the check cannot be made in time, and says Auth’s trail may be left', async () => {
    const a = await owner('delete-busy-check');
    const store = fakeStorage(filesOf(a.user.userId));
    await recordAuthAudit(ownEvent(a.user, 'login'));
    const pool = createDb(TEST_DATABASE_URL, { max: 1 });
    const held: { release?: () => Promise<void> } = {};
    try {
      const deletes = authDeletes(admin);
      const recorder = ports(admin, async (userId) => {
        await deletes(userId);
        const hold = await holdPool(pool);
        held.release = hold.release;
      });
      const result = await deleteAccount(pool, web(a.user), recorder.ports, asked({ acquireTimeoutMs: 200 }));
      await held.release?.();
      expect({
        status: result.status,
        authLog: authLog(result),
        late: lateFiles(result),
        files: under(store, a.user.userId),
        authAudit: await authAuditMentions(a.user),
        stepErrors: recorder.stepErrors,
      }).toStrictEqual({
        status: 'deleted',
        // Null: the purge could not run either; the adapter's log names the owner for an operator.
        authLog: null,
        late: 0,
        files: [],
        authAudit: 2,
        stepErrors: ['confirm', 'auth_log'],
      });
    } finally {
      await held.release?.();
      await pool.end({ timeout: 5 });
    }
  });

  it('reports already deleted when another deletion finished between the session check and this one', async () => {
    const a = await owner('delete-already-gone');
    const store = fakeStorage([]);
    await recordAuthAudit(ownEvent(a.user, 'login'));
    // Another tab's deletion: everything already went, except an upload that landed after its sweep.
    await deleteAsGoTrue(admin, a.user.userId);
    const late = `${a.user.userId}/statements/2026/${crypto.randomUUID()}.csv`;
    store.objects.add(late);
    const recorder = ports(admin);
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked());
    expect({
      result,
      files: under(store, a.user.userId),
      authAudit: await authAuditMentions(a.user),
      deleteCalls: recorder.deleteCalls,
    }).toStrictEqual({
      // Finishing what the other deletion may not have: the sweep and Auth's trail.
      result: { status: 'already_deleted', lateFilesRemoved: 1, authLogRemoved: 2 },
      files: [],
      authAudit: 0,
      deleteCalls: [],
    });
  });

  it('two tabs confirming at once both end deleted, and neither says “nothing was deleted” or “still here”', async () => {
    const a = await owner('delete-two-tabs');
    const store = fakeStorage(filesOf(a.user.userId));
    const recorder = ports(admin);
    const results = await Promise.all([
      deleteAccount(testSql(), web(a.user), recorder.ports, asked()),
      deleteAccount(testSql(), web(a.user), recorder.ports, asked()),
    ]);
    const statuses = results.map((r) => r.status);
    expect({
      notEnded: statuses.filter((status) => !['deleted', 'already_deleted'].includes(status)),
      someoneDeleted: statuses.includes('deleted'),
      authUserLeft: await authUserLeft(a.user.userId),
      rowsLeft: await totalRows(a.user.userId),
      files: under(store, a.user.userId),
      // Each call purges after its own Auth call, so a `user_deleted` entry the second wrote goes too.
      authAudit: await authAuditMentions(a.user),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({
      notEnded: [],
      someoneDeleted: true,
      authUserLeft: 0,
      rowsLeft: 0,
      files: [],
      authAudit: 0,
      stepErrors: [],
    });
  });

  it('stops at the account, never hangs, when Auth never answers and never deleted the user', async () => {
    const a = await owner('delete-auth-silent');
    const store = fakeStorage(filesOf(a.user.userId));
    const recorder = ports(admin, never);
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked({ stepTimeoutMs: 300 }));
    expect({
      result,
      authUserLeft: await authUserLeft(a.user.userId),
      files: under(store, a.user.userId),
      log: await auditActions(a.user.userId),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({
      result: {
        status: 'stopped',
        stoppedAt: 'account',
        revoked: { devices: 1, agentTokens: 1, oauthGrants: 1, pushSubscriptions: 1, apnsTokens: 1 },
        filesRemoved: 2,
      },
      // The existence check found the account: "still here" is the truth, and a retry finishes.
      authUserLeft: 1,
      files: [],
      log: ['account.delete:ok', 'account.delete_stopped:error'],
      stepErrors: ['account'],
    });
  });

  it('still reports deleted, never hangs, when the sweep after the account never answers', async () => {
    const a = await owner('delete-sweep-silent');
    // The sweep's delete is the second: Storage holds its answer.
    const store = fakeStorage(filesOf(a.user.userId), { beforeDelete: silentAt(2) });
    const late = `${a.user.userId}/receipts/2026/${crypto.randomUUID()}.jpg`;
    const recorder = ports(admin, afterUpload(admin, store, late));
    const result = await deleteAccount(testSql(), web(a.user), recorder.ports, asked({ stepTimeoutMs: 300 }));
    expect({
      status: result.status,
      late: lateFiles(result),
      authUserLeft: await authUserLeft(a.user.userId),
      stepErrors: recorder.stepErrors,
    }).toStrictEqual({ status: 'deleted', late: null, authUserLeft: 0, stepErrors: ['late_files'] });
  });
});
