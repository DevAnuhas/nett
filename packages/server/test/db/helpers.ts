/**
 * Shared helpers for tests that hit the local Supabase Postgres (bun run db:start).
 * Hygiene contract (AGENTS.md): every file creates its own users with createTestUser() and
 * deletes them in afterAll via deleteTestUsers(). Never truncate tables; never rely on rows
 * another file created; never keep module-level mutable state.
 */
import { createDb, withUser } from '../../src/db.ts';
import type { Actor, Ctx, Sql } from '../../src/db.ts';

export const TEST_DATABASE_URL =
  process.env.NETT_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

let sqlSingleton: Sql | null = null;
/** One pool per worker (isolate: false shares it across files). Closed by the setup file. */
export function testSql(): Sql {
  sqlSingleton ??= createDb(TEST_DATABASE_URL, { max: 4 });
  return sqlSingleton;
}
export async function closeTestSql(): Promise<void> {
  if (sqlSingleton) await sqlSingleton.end({ timeout: 5 });
  sqlSingleton = null;
}

export interface TestUser {
  userId: string;
  email: string;
}

/** Inserts an auth user directly (the bootstrap trigger creates profile + system places). */
export async function createTestUser(label = 'user'): Promise<TestUser> {
  const userId = crypto.randomUUID();
  const email = `${label}-${userId.slice(0, 8)}@nett.test`;
  await testSql()`
    insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (${userId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email}, '{}', '{}', now(), now())`;
  return { userId, email };
}

/**
 * A connection as supabase_admin (superuser in the local/CI image), which can act as
 * supabase_auth_admin: the role Supabase Auth deletes users with, which has no access to schema
 * `nett`. The caller ends it (`await sql.end({ timeout: 5 })`) in afterAll.
 */
export function supabaseAdminSql(): Sql {
  const url = new URL(TEST_DATABASE_URL);
  url.username = 'supabase_admin';
  return createDb(url.toString(), { max: 1 });
}

/** Deletes an auth user the way Supabase Auth's Admin API does: as supabase_auth_admin. Rows deleted. */
export async function deleteAsAuth(admin: Sql, userId: string): Promise<number> {
  return admin.begin(async (tx) => {
    await tx.unsafe('set local role supabase_auth_admin');
    const deleted = await tx`delete from auth.users where id = ${userId}`;
    return deleted.count;
  });
}

export async function deleteTestUsers(...users: TestUser[]): Promise<void> {
  if (users.length === 0) return;
  await testSql()`delete from auth.users where id = any(${users.map((u) => u.userId)}::uuid[])`;
}

/** Runs fn as the user through the real withUser path (RLS applies). */
export async function asUser<T>(
  user: TestUser,
  fn: (ctx: Ctx) => Promise<T>,
  opts: { actor?: Partial<Actor>; now?: Date; readOnly?: boolean } = {},
): Promise<T> {
  const actor: Actor = { type: 'web', userId: user.userId, ...opts.actor };
  return withUser(testSql(), actor, fn, { now: opts.now, readOnly: opts.readOnly });
}
