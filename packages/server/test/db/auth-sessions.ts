/**
 * Supabase Auth sessions and OAuth clients for DB tests, written as GoTrue v2.199.0 writes them
 * (auth.sessions, auth.oauth_clients; the bare test image gets both from
 * fixtures/gotrue-sessions.sql, a real stack has GoTrue's own). Synthetic values only.
 *
 * Isolation (AGENTS.md): a session belongs to its test user and goes when the user is deleted. An
 * OAuth client belongs to no user, so each file creates its own with createTestOAuthClient() and
 * deletes it in afterAll with deleteTestOAuthClients(), which deletes its sessions too (GoTrue's
 * foreign key cascades, here and on a real stack).
 */
import { testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

export interface SessionOptions {
  /** The session's end (auth.sessions.not_after); none by default, as GoTrue without a time box. */
  notAfter?: Date;
}

/** A person's own sign-in session (no oauth_client_id), as GoTrue starts one at sign-in. Its id. */
export async function startSignInSession(user: TestUser, opts: SessionOptions = {}): Promise<string> {
  const id = crypto.randomUUID();
  await testSql()`
    insert into auth.sessions (id, user_id, created_at, not_after, oauth_client_id)
    values (${id}, ${user.userId}, now(), ${opts.notAfter ?? null}, null)`;
  return id;
}

/**
 * An OAuth client's grant session for `user`, as GoTrue starts one when the client exchanges its
 * authorization code: the row names the client. Its id (the client's access token's `session_id`).
 */
export async function startClientSession(
  user: TestUser,
  clientId: string,
  opts: SessionOptions = {},
): Promise<string> {
  const id = crypto.randomUUID();
  await testSql()`
    insert into auth.sessions (id, user_id, created_at, not_after, oauth_client_id)
    values (${id}, ${user.userId}, now(), ${opts.notAfter ?? null}, ${clientId})`;
  return id;
}

/** Sign out everywhere: GoTrue deletes every session of the account, a client's grant sessions too. */
export async function endAllSessions(user: TestUser): Promise<void> {
  await testSql()`delete from auth.sessions where user_id = ${user.userId}`;
}

/**
 * A dynamically registered public client, as an MCP client registers itself (PKCE, no secret).
 * Returns its id: GoTrue's client id, the `client_id` its access tokens carry.
 */
export async function createTestOAuthClient(name = 'Sample MCP client'): Promise<string> {
  const id = crypto.randomUUID();
  await testSql()`
    insert into auth.oauth_clients
      (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method)
    values
      (${id}, 'dynamic', 'http://127.0.0.1:9/callback', 'authorization_code,refresh_token', ${name}, 'public', 'none')`;
  return id;
}

/** Deletes test OAuth clients, and with them their grant sessions. */
export async function deleteTestOAuthClients(...ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await testSql()`delete from auth.oauth_clients where id = any(${ids}::uuid[])`;
}
