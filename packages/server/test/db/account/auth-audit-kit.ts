/**
 * Supabase Auth's own audit log (auth.audit_log_entries), as GoTrue v2.199 writes it, for the
 * deletion tests. The shapes were read from a local stack's log: a person's own events (login,
 * logout, a code or link asked for) name them as the actor, by id and email; an Admin API call made
 * with the secret key names the service actor and puts the person in `traits` (user_signedup,
 * user_modified, user_deleted). Every value here is synthetic. Callers remove what they wrote with
 * forgetAuthAudit in afterAll: nothing cascades to this table.
 */
import type { Sql } from '../../../src/db.ts';
import { testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

/** GoTrue's actor for an Admin API call made with the secret key. */
export const SERVICE_ACTOR = '00000000-0000-0000-0000-000000000000';

/** A synthetic address from the documentation range (RFC 5737). */
export const SAMPLE_IP = '192.0.2.10';

export type AuthAuditPayload = Record<string, unknown>;

/** The person's own event: `login`, `logout`, `user_recovery_requested`, `token_refreshed`. */
export function ownEvent(user: TestUser, action: string): AuthAuditPayload {
  return {
    action,
    actor_id: user.userId,
    actor_username: user.email,
    actor_via_sso: false,
    log_type: action === 'login' || action === 'logout' ? 'account' : 'user',
    ...(action === 'login' ? { traits: { provider: 'email' } } : {}),
  };
}

/** An Admin API event about the person: `user_signedup`, `user_modified`, `user_deleted`. */
export function adminEvent(user: TestUser, action: string): AuthAuditPayload {
  return {
    action,
    actor_id: SERVICE_ACTOR,
    actor_username: 'service_role',
    actor_via_sso: false,
    log_type: 'team',
    traits: { user_email: user.email, user_id: user.userId, user_phone: '' },
  };
}

/** Writes one entry as GoTrue does, with the request's address. Returns its id. */
export async function recordAuthAudit(payload: AuthAuditPayload, ip = SAMPLE_IP): Promise<string> {
  const id = crypto.randomUUID();
  await testSql()`
    insert into auth.audit_log_entries (instance_id, id, payload, created_at, ip_address)
    values (${SERVICE_ACTOR}, ${id}, ${testSql().json(payload)}, now(), ${ip})`;
  return id;
}

/** Entries that still name the person anywhere: their id or their email, in any field. */
export async function authAuditMentions(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from auth.audit_log_entries
    where strpos(payload::text, ${user.userId}) > 0
       or strpos(lower(payload::text), ${user.email.toLowerCase()}) > 0`;
  return row?.n ?? 0;
}

/** Whether each entry is still there, by id. */
export async function authAuditLeft(ids: readonly string[]): Promise<string[]> {
  const rows = await testSql()<{ id: string }[]>`
    select id from auth.audit_log_entries where id = any(${[...ids]}::uuid[])`;
  const left = new Set(rows.map((r) => r.id));
  return ids.filter((id) => left.has(id));
}

/** Removes every entry naming these users (afterAll): nothing cascades to Auth's audit log. */
export async function forgetAuthAudit(users: readonly TestUser[]): Promise<void> {
  if (users.length === 0) return;
  const ids = users.map((u) => u.userId);
  await testSql()`
    delete from auth.audit_log_entries
    where payload->>'actor_id' = any(${ids}) or payload->'traits'->>'user_id' = any(${ids})`;
}

/**
 * Deletes an auth user as Supabase Auth's Admin API does: as supabase_auth_admin, in one transaction
 * that also writes GoTrue's `user_deleted` entry naming them (id and email). Rows deleted: 0 when
 * there was no such user (Auth then answers `user_not_found`).
 */
export async function deleteAsGoTrue(admin: Sql, userId: string): Promise<number> {
  return admin.begin(async (tx) => {
    await tx.unsafe('set local role supabase_auth_admin');
    const [found] = await tx<{ email: string }[]>`
      select coalesce(email, '') as email from auth.users where id = ${userId}`;
    if (found === undefined) return 0;
    const payload = adminEvent({ userId, email: found.email }, 'user_deleted');
    await tx`
      insert into auth.audit_log_entries (instance_id, id, payload, created_at, ip_address)
      values (${SERVICE_ACTOR}, ${crypto.randomUUID()}, ${tx.json(payload)}, now(), ${SAMPLE_IP})`;
    const deleted = await tx`delete from auth.users where id = ${userId}`;
    return deleted.count;
  });
}
