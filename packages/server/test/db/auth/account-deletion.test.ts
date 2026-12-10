/**
 * Deleting an account queues every kept Apple refresh token for revocation (D-186,
 * docs/sign-in-providers.md §4.3): an `apple_token` follow-up per token, `<owner id> <client id>
 * <envelope>`, written on the system path after the files are gone and before the auth user is
 * deleted, whose cascade then removes the tokens. A deletion that cannot queue them stops before the
 * account goes, so no token is ever left without a way to revoke it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import type { Sql } from '../../../src/db.ts';
import { fakeStorage } from '../../support/fake-storage.ts';
import { createTestUser, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { forgetAuthAudit } from '../account/auth-audit-kit.ts';
import { asked, auditActions, authDeletes, filesOf, flakyAuth, ports, web } from '../account/deletion-kit.ts';
import { MAX_TOKEN_LENGTH } from '../../../src/auth/apple-seal.ts';
import { keepAppleRefreshToken } from '../../../src/auth/apple-tokens.ts';
import { APP, WEB, cleanUp, followupsOf, randomToken, refreshToken, testSealKey, tokensOf } from './kit.ts';

/**
 * The pool, except that a statement containing `marker` fails as an unreachable database would.
 * Everything else reaches the database as usual.
 */
function failingOn(sql: Sql, marker: string): Sql {
  return new Proxy(sql, {
    apply(target, thisArg, args: unknown[]) {
      const [strings] = args;
      if (Array.isArray(strings) && strings.join('').includes(marker)) {
        return { signal: unreachable };
      }
      return Reflect.apply(target, thisArg, args) as unknown;
    },
  });
}

async function unreachable(): Promise<never> {
  throw new Error('the database could not be reached');
}

/** The follow-ups' subjects with the envelopes left out: owner and client id. */
async function queued(user: TestUser): Promise<string[]> {
  const rows = await followupsOf(user.userId);
  return rows.map((r) => r.subject.split(' ').slice(0, 2).join(' '));
}

describe('account deletion and Sign in with Apple', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    const ids = users.map((u) => u.userId);
    await admin`delete from nett.deletion_followups where kind = 'revenuecat_customer' and subject = any(${ids})`;
    await admin.end({ timeout: 5 });
    await forgetAuthAudit(users);
    await cleanUp(users);
  });

  /** A person who signed in with Apple in the app and on the web. */
  async function appleUser(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    const key = await testSealKey();
    for (const clientId of [APP, WEB]) {
      // oxlint-disable-next-line no-await-in-loop -- two tokens, in order
      await keepAppleRefreshToken(
        testSql(),
        { ownerId: user.userId, clientId, refreshToken: refreshToken() },
        { sealKey: key.publicKey },
      );
    }
    return user;
  }

  it('queues every kept token, with its client id and envelope, before the auth user is deleted', async () => {
    const user = await appleUser('del-apple');
    fakeStorage(filesOf(user.userId));
    const kept = await tokensOf(user);
    const seenAtAuth: string[][] = [];
    const deletes = authDeletes(admin);
    const recorder = ports(admin, async (userId) => {
      const rows = await followupsOf(user.userId);
      seenAtAuth.push(rows.map((r) => r.subject));
      await deletes(userId);
    });
    const result = await deleteAccount(testSql(), web(user), recorder.ports, asked());
    const subjects = kept.map((t) => `${user.userId} ${t.client_id} ${t.envelope}`);
    expect(result.status).toBe('deleted');
    expect(seenAtAuth).toStrictEqual([subjects]);
    await expect(followupsOf(user.userId)).resolves.toMatchObject(
      subjects.map((subject) => ({ subject, attempts: 0, given_up_at: null })),
    );
    await expect(tokensOf(user)).resolves.toStrictEqual([]);
  });

  it('queues nothing when the deletion stops at the files, and keeps the tokens', async () => {
    const user = await appleUser('del-apple-files');
    fakeStorage(filesOf(user.userId), { failDelete: 1 });
    const result = await deleteAccount(testSql(), web(user), ports(admin).ports, asked());
    expect(result).toMatchObject({ status: 'stopped', stoppedAt: 'files' });
    await expect(queued(user)).resolves.toStrictEqual([]);
    await expect(tokensOf(user)).resolves.toHaveLength(2);
  });

  it('stops before the account when the tokens cannot be queued, and says so', async () => {
    const user = await appleUser('del-apple-noqueue');
    fakeStorage(filesOf(user.userId));
    const recorder = ports(admin);
    const result = await deleteAccount(
      failingOn(testSql(), 'queue_apple_token_followups'),
      web(user),
      recorder.ports,
      asked(),
    );
    expect(result).toMatchObject({ status: 'stopped', stoppedAt: 'account', filesRemoved: 2 });
    expect({ authCalls: recorder.deleteCalls, stepErrors: recorder.stepErrors }).toStrictEqual({
      authCalls: [],
      stepErrors: ['followups'],
    });
    await expect(auditActions(user.userId)).resolves.toStrictEqual([
      'account.delete:ok',
      'account.delete_stopped:error',
    ]);
    await expect(tokensOf(user)).resolves.toHaveLength(2);
  });

  it('keeps one follow-up per token when a stopped deletion is tried again and finishes', async () => {
    const user = await appleUser('del-apple-retry');
    fakeStorage(filesOf(user.userId));
    const state = { down: true };
    const recorder = ports(admin, flakyAuth(admin, state));
    const first = await deleteAccount(testSql(), web(user), recorder.ports, asked());
    expect(first).toMatchObject({ status: 'stopped', stoppedAt: 'account' });
    state.down = false;
    const second = await deleteAccount(testSql(), web(user), recorder.ports, asked());
    expect(second.status).toBe('deleted');
    await expect(queued(user)).resolves.toStrictEqual([`${user.userId} ${APP}`, `${user.userId} ${WEB}`]);
  });

  it('deletes a person whose kept tokens are the longest a seal takes: the queue’s key holds them', async () => {
    const user = await createTestUser('del-apple-longest');
    users.push(user);
    const key = await testSealKey(`k${'x'.repeat(63)}`);
    for (const clientId of [APP, WEB]) {
      // oxlint-disable-next-line no-await-in-loop -- two tokens, in order
      await keepAppleRefreshToken(
        testSql(),
        { ownerId: user.userId, clientId, refreshToken: randomToken(MAX_TOKEN_LENGTH) },
        { sealKey: key.publicKey },
      );
    }
    fakeStorage(filesOf(user.userId));
    const result = await deleteAccount(testSql(), web(user), ports(admin).ports, asked());
    const rows = await followupsOf(user.userId);
    expect({ status: result.status, queued: rows.length }).toStrictEqual({ status: 'deleted', queued: 2 });
    expect(Math.min(...rows.map((r) => r.subject.length))).toBeGreaterThan(1600);
  });

  it('still deletes a person who kept no Apple token, queuing none', async () => {
    const user = await createTestUser('del-apple-none');
    users.push(user);
    fakeStorage(filesOf(user.userId));
    const result = await deleteAccount(testSql(), web(user), ports(admin).ports, asked());
    expect(result.status).toBe('deleted');
    await expect(queued(user)).resolves.toStrictEqual([]);
  });
});
