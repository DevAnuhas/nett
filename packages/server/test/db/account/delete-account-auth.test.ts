/**
 * Deleting an account (D-107) where Supabase Auth's own behaviour matters, with fakes of its own
 * (written apart from delete-account.test.ts, so the two don't share blind spots):
 *
 * 1. Auth's Admin API can commit the delete and still fail to answer (a gateway timeout or a 502 on
 *    the way back). The account is then gone, so the result must say deleted, never "Your account
 *    and your ledger are still here", and the sweep for late uploads must still run.
 * 2. GoTrue keeps its own audit trail in auth.audit_log_entries: every sign-in, with the person's
 *    id and email address, and, when an admin deletes a user, a `user_deleted` entry naming that
 *    user's id and email. Nothing references auth.users there, so nothing cascades: the deletion
 *    must remove them itself.
 *
 * Synthetic users, a fake Storage (test/support/fake-storage.ts), and an Auth fake that deletes as
 * Supabase Auth does (as supabase_auth_admin). Each test owns its users.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { deleteAccount } from '../../../src/account-deletion.ts';
import type { AccountDeletionPorts } from '../../../src/account-deletion.ts';
import type { Actor, Sql } from '../../../src/db.ts';
import { DELETE_ACCOUNT_PHRASE } from '../../../src/typed-confirmation.ts';
import { fakeStorage, STORAGE_CONFIG } from '../../support/fake-storage.ts';
import type { FakeStorage } from '../../support/fake-storage.ts';
import { deleteAsAuth, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { fullOwner, rowsPerTable } from './account-kit.ts';
import type { FullOwner } from './account-kit.ts';

const NOW = new Date('2026-12-04T10:00:00+05:30');

/** The call as the web makes it: the phrase the person typed, and deadlines on every database step and every call to Storage or Auth. */
const ASKED = {
  confirmation: DELETE_ACCOUNT_PHRASE,
  now: NOW,
  acquireTimeoutMs: 10_000,
  stepTimeoutMs: 2000,
};

/** GoTrue's actor for an Admin API call made with the secret key. */
const SERVICE_ACTOR = '00000000-0000-0000-0000-000000000000';

function web(user: TestUser): Actor {
  return { type: 'web', userId: user.userId, id: 'sample-session', label: 'Sample browser' };
}

function under(store: FakeStorage, owner: string): string[] {
  return [...store.objects].filter((p) => p.startsWith(`${owner}/`));
}

async function totalRows(owner: string): Promise<number> {
  return Object.values(await rowsPerTable(owner)).reduce((sum, n) => sum + n, 0);
}

function ports(deleteUser: AccountDeletionPorts['authAdmin']['deleteUser']): AccountDeletionPorts {
  return {
    storage: STORAGE_CONFIG,
    authAdmin: { deleteUser },
    onStepError: () => {
      // The result is what these tests read; the step log is the adapter's.
    },
  };
}

/** A sign-in as GoTrue records it in its audit log (log_type account, the person as the actor). */
async function recordSignIn(user: TestUser): Promise<void> {
  const payload = {
    action: 'login',
    actor_id: user.userId,
    actor_username: user.email,
    actor_via_sso: false,
    log_type: 'account',
    traits: { provider: 'email' },
  };
  await testSql()`
    insert into auth.audit_log_entries (id, payload, created_at)
    values (${crypto.randomUUID()}, ${testSql().json(payload)}, now())`;
}

/** Auth's own delete: the row goes as supabase_auth_admin, and GoTrue logs `user_deleted` (admin actor). */
async function authDeletes(admin: Sql, user: TestUser): Promise<void> {
  const deleted = await deleteAsAuth(admin, user.userId);
  if (deleted === 0) return;
  const payload = {
    action: 'user_deleted',
    actor_id: SERVICE_ACTOR,
    actor_username: 'service_role',
    actor_via_sso: false,
    log_type: 'team',
    traits: { user_email: user.email, user_id: user.userId, user_phone: '' },
  };
  await testSql()`
    insert into auth.audit_log_entries (id, payload, created_at)
    values (${crypto.randomUUID()}, ${testSql().json(payload)}, now())`;
}

/** GoTrue audit entries that still name the person, by id or by email. */
async function authAuditMentions(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from auth.audit_log_entries
    where strpos(payload::text, ${user.userId}) > 0 or strpos(lower(payload::text), ${user.email.toLowerCase()}) > 0`;
  return row?.n ?? 0;
}

describe('delete account, and what Supabase Auth does', () => {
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
    // The audit entries this file wrote, which nothing cascades (only these users' ids).
    const ids = users.map((u) => u.userId);
    await testSql()`
      delete from auth.audit_log_entries
      where payload->>'actor_id' = any(${ids}) or payload->'traits'->>'user_id' = any(${ids})`;
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<FullOwner> {
    const made = await fullOwner(label);
    users.push(made.user);
    return made;
  }

  it('reports deleted, and sweeps late uploads, when Auth deleted the user but its answer was lost', async () => {
    const a = await owner('delete-auth-lost-answer');
    const store = fakeStorage([`${a.user.userId}/statements/2026/${crypto.randomUUID()}.csv`]);
    const late = `${a.user.userId}/receipts/2026/${crypto.randomUUID()}.jpg`;
    const result = await deleteAccount(
      testSql(),
      web(a.user),
      ports(async () => {
        store.objects.add(late); // an import in another tab lands while Auth works
        await authDeletes(admin, a.user); // Auth commits the delete...
        throw new Error('auth admin delete user failed: 504'); // ...and the gateway times out on the way back
      }),
      ASKED,
    );
    const authUser = await testSql()`select 1 from auth.users where id = ${a.user.userId}`;
    expect({
      // Precondition: the account really is gone.
      authUserLeft: authUser.length,
      rowsLeft: await totalRows(a.user.userId),
      // Never "Your account and your ledger are still here" for an account that is gone.
      status: result.status,
      files: under(store, a.user.userId),
    }).toStrictEqual({ authUserLeft: 0, rowsLeft: 0, status: 'deleted', files: [] });
  });

  it('leaves nothing in Auth’s audit log that names the person: neither their id nor their email', async () => {
    const a = await owner('delete-auth-audit');
    fakeStorage([]);
    await recordSignIn(a.user);
    await recordSignIn(a.user);
    const before = await authAuditMentions(a.user);
    const result = await deleteAccount(
      testSql(),
      web(a.user),
      ports(async () => authDeletes(admin, a.user)),
      ASKED,
    );
    expect({ before, status: result.status, after: await authAuditMentions(a.user) }).toStrictEqual({
      before: 2,
      status: 'deleted',
      after: 0,
    });
  });
});
