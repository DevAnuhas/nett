/**
 * Deleting an account queues the RevenueCat customer's deletion (D-155, D-180, docs/billing.md §6):
 * a `revenuecat_customer` follow-up holding the lowercase user id, written on the system path after
 * the files are gone and before the auth user is deleted. A deletion that cannot queue it stops
 * before the account goes, so nothing at RevenueCat is ever left without a way to remove it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import type { Sql } from '../../../src/db.ts';
import { fakeStorage } from '../../support/fake-storage.ts';
import { createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { forgetAuthAudit } from '../account/auth-audit-kit.ts';
import { asked, auditActions, authDeletes, filesOf, flakyAuth, ports, web } from '../account/deletion-kit.ts';

interface Followup {
  subject: string;
  attempts: number;
  given_up_at: Date | null;
}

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

describe('account deletion and RevenueCat', () => {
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
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  async function followups(user: TestUser): Promise<Followup[]> {
    return [
      ...(await admin<Followup[]>`
        select subject, attempts, given_up_at from nett.deletion_followups
        where kind = 'revenuecat_customer' and subject = ${user.userId}`),
    ];
  }

  it('queues the customer, with the lowercase user id only, before the auth user is deleted', async () => {
    const user = await person('del-rc');
    fakeStorage(filesOf(user.userId));
    const seenAtAuth: Followup[][] = [];
    const deletes = authDeletes(admin);
    const recorder = ports(admin, async (userId) => {
      seenAtAuth.push(await followups(user));
      await deletes(userId);
    });
    const result = await deleteAccount(testSql(), web(user), recorder.ports, asked());
    expect(result.status).toBe('deleted');
    expect(seenAtAuth).toStrictEqual([[{ subject: user.userId, attempts: 0, given_up_at: null }]]);
    await expect(followups(user)).resolves.toStrictEqual([
      { subject: user.userId, attempts: 0, given_up_at: null },
    ]);
  });

  it('queues nothing when the deletion stops at the files: the account is still there', async () => {
    const user = await person('del-rc-files');
    fakeStorage(filesOf(user.userId), { failDelete: 1 });
    const result = await deleteAccount(testSql(), web(user), ports(admin).ports, asked());
    expect(result).toMatchObject({ status: 'stopped', stoppedAt: 'files' });
    await expect(followups(user)).resolves.toStrictEqual([]);
  });

  it('stops before the account when the customer cannot be queued, and says so', async () => {
    const user = await person('del-rc-noqueue');
    fakeStorage(filesOf(user.userId));
    const recorder = ports(admin);
    const result = await deleteAccount(
      failingOn(testSql(), 'queue_deletion_followup'),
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
  });

  it('keeps one follow-up when a stopped deletion is tried again and finishes', async () => {
    const user = await person('del-rc-retry');
    fakeStorage(filesOf(user.userId));
    const state = { down: true };
    const recorder = ports(admin, flakyAuth(admin, state));
    const first = await deleteAccount(testSql(), web(user), recorder.ports, asked());
    expect(first).toMatchObject({ status: 'stopped', stoppedAt: 'account' });
    state.down = false;
    const second = await deleteAccount(testSql(), web(user), recorder.ports, asked());
    expect(second.status).toBe('deleted');
    await expect(followups(user)).resolves.toHaveLength(1);
  });

  it('queues nothing for the demo workspace, which cannot be deleted', async () => {
    const demo = await person('del-rc-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    fakeStorage([]);
    await expect(deleteAccount(testSql(), web(demo), ports(admin).ports, asked())).rejects.toMatchObject({
      code: 'permission_denied',
    });
    await expect(followups(demo)).resolves.toStrictEqual([]);
  });
});
