/**
 * Owner: platform builder. The ONLY module that uses the raw connection (postgres role).
 * Token resolution (before the owner is known), job enumeration, and what deleting an account asks
 * of Supabase Auth's own tables. Nothing here reads user data beyond ids.
 */
import type { Sql, TxSql } from './db.ts';
import type { TokenScope } from '@nett/core/types.ts';
import { isTokenShape, sha256Hex } from './platform/tokens.ts';
import { isUuid } from './platform/validate.ts';

/**
 * Hash of a value that is never a real token's hash. Malformed tokens still run one hash and one
 * lookup, so unknown, malformed and revoked tokens all cost the same and answer the same (null).
 */
const NO_TOKEN = 'nett:no-such-token';

async function lookupHash(kind: 'device' | 'agent', token: string): Promise<string> {
  return sha256Hex(isTokenShape(kind, token) ? token : NO_TOKEN);
}

/**
 * Device token -> owner. Updates last_used_at. `recentCount` = originals this device stored in the
 * last minute (informational; the ingest rate limit counts every audited call, see platform/ingest-http.ts).
 * Unknown, malformed and revoked tokens all return null.
 */
export async function resolveDeviceToken(
  sql: Sql,
  token: string,
): Promise<{ userId: string; deviceId: string; deviceName: string; recentCount: number } | null> {
  const hash = await lookupHash('device', token);
  const rows = await sql<
    { owner_id: string; device_id: string; device_name: string; recent_count: number }[]
  >`
    select owner_id, device_id, device_name, recent_count from nett.resolve_device_token(${hash})`;
  const [row] = rows;
  if (row === undefined || !isTokenShape('device', token)) return null;
  return {
    userId: row.owner_id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    recentCount: row.recent_count,
  };
}

/** Personal access token -> owner + scope. Updates last_used_at. Unknown, revoked, expired: null. */
export async function resolveAgentToken(
  sql: Sql,
  token: string,
): Promise<{ userId: string; tokenId: string; tokenName: string; scope: TokenScope } | null> {
  const hash = await lookupHash('agent', token);
  const rows = await sql<{ owner_id: string; token_id: string; token_name: string; scope: TokenScope }[]>`
    select owner_id, token_id, token_name, scope::text from nett.resolve_agent_token(${hash})`;
  const [row] = rows;
  if (row === undefined || !isTokenShape('agent', token)) return null;
  return { userId: row.owner_id, tokenId: row.token_id, tokenName: row.token_name, scope: row.scope };
}

/**
 * The user's active Nett grant for an OAuth client, after the client's access token was verified.
 * Updates last_used_at. No grant, or a revoked one: null.
 */
export async function resolveOAuthGrant(
  sql: Sql,
  userId: string,
  clientId: string,
): Promise<{ grantId: string; clientName: string | null; scope: TokenScope } | null> {
  if (!isUuid(userId) || clientId.length === 0 || clientId.length > 200) return null;
  const rows = await sql<{ grant_id: string; client_name: string | null; scope: TokenScope }[]>`
    select grant_id, client_name, scope::text from nett.resolve_oauth_grant(${userId}, ${clientId})`;
  const [row] = rows;
  if (row === undefined) return null;
  return { grantId: row.grant_id, clientName: row.client_name, scope: row.scope };
}

/** Every owner with their scheduling preferences, for the hourly tick (nett.list_job_owners). */
export async function listOwnersForJobs(
  sql: Sql,
): Promise<
  { userId: string; timeZone: string; digestHour: number; cashCheckWeekday: number; isDemo: boolean }[]
> {
  const rows = await sql<
    {
      owner_id: string;
      timezone: string;
      digest_hour: number;
      cash_check_weekday: number;
      is_demo: boolean;
    }[]
  >`select owner_id, timezone, digest_hour, cash_check_weekday, is_demo from nett.list_job_owners()`;
  return rows.map((r) => ({
    userId: r.owner_id,
    timeZone: r.timezone,
    digestHour: r.digest_hour,
    cashCheckWeekday: r.cash_check_weekday,
    isDemo: r.is_demo,
  }));
}

/** Owners with notifications still to send, oldest first (ids only; the dispatcher reads rows through RLS). */
export async function listOwnersWithUnsentNotifications(sql: Sql, limit = 200): Promise<string[]> {
  const rows = await sql<{ owner_id: string }[]>`
    select owner_id from nett.list_owners_with_unsent_notifications(${limit})`;
  return rows.map((r) => r.owner_id);
}

/**
 * Wipes every row of a demo workspace and re-bootstraps it (nett.wipe_demo_owner). The function
 * itself refuses any owner whose profile is not is_demo. Returns the number of rows deleted.
 */
export async function wipeDemoOwner(sql: Sql, userId: string): Promise<number> {
  if (!isUuid(userId)) throw new RangeError('wipeDemoOwner: invalid user id');
  const rows = await sql<{ deleted: number }[]>`select nett.wipe_demo_owner(${userId}) as deleted`;
  return rows[0]?.deleted ?? 0;
}

/**
 * Logs that Nett asked Supabase Auth to send a sign-in email (nett.record_auth_email_send): when
 * only, never an address or a user, because the built-in mailer's limit is project-wide. Rows older
 * than a day are pruned in the same call.
 */
export async function recordAuthEmailSend(sql: Sql | TxSql, at: Date): Promise<void> {
  await sql`select nett.record_auth_email_send(${at})`;
}

/** The oldest logged sign-in email sent after `since`, or null when there was none. */
export async function oldestAuthEmailSendSince(sql: Sql | TxSql, since: Date): Promise<Date | null> {
  const rows = await sql<{ oldest: Date | null }[]>`select nett.oldest_auth_email_send(${since}) as oldest`;
  return rows[0]?.oldest ?? null;
}

/**
 * A person's own sign-in, as a verified access token names it: its `sub` and its `session_id`.
 * Named fields, never two positional strings, so the user and the session can't be swapped.
 */
export interface SignInSession {
  userId: string;
  sessionId: string;
}

/** An OAuth client's grant session, as its verified access token names it: `sub`, `session_id`, `client_id`. */
export interface ClientSession {
  userId: string;
  sessionId: string;
  clientId: string;
}

/**
 * Withdraws a session check: still waiting for a connection, it is never sent; running, it is
 * cancelled. A signal alone doesn't bound the wait: for a query with parameters postgres.js first
 * waits on a Parse/Describe round trip, and an abort during it only marks the query halted (no
 * cancel, no reject). So callers race the check with withinDeadline (db.ts), which answers at the
 * deadline whatever the database does, and passes its signal here.
 */
export interface SessionCheckOptions {
  signal?: AbortSignal;
}

/**
 * How long the app API's and MCP's session checks may wait, for a pool connection and the query
 * together, before the answer is unknown: a 503 with Retry-After, never a sign-out (D-090, D-118).
 * Both Edge functions have a pool of two connections. When both are busy, or the database stops
 * answering with the query on the wire, the caller gets a 503 to retry instead of a request held
 * until the runtime kills it. The web bounds the same check with its own READ_ACQUIRE_TIMEOUT_MS.
 */
export const SESSION_CHECK_TIMEOUT_MS = 8000;

/**
 * Whether a person's own sign-in session is still live (nett.sign_in_session_is_active, D-118): the
 * session exists, belongs to `userId`, is not an OAuth client's (D-111's second layer) and has not
 * reached its end time. The web and the app API ask on every request on top of the access token's
 * signature, so a token whose session was ended (a link tapped, Sign out) stops working at once.
 * An id that is not a UUID is false without asking. Throws when the database cannot answer.
 * Callers treat that as unknown, never as signed out: the web signs nobody in and ends nothing, the
 * app API answers 503 (D-090).
 */
export async function signInSessionIsActive(
  sql: Sql | TxSql,
  session: SignInSession,
  opts: SessionCheckOptions = {},
): Promise<boolean> {
  if (!isUuid(session.sessionId) || !isUuid(session.userId)) return false;
  const rows = await sql<{ active: boolean }[]>`
    select nett.sign_in_session_is_active(${session.sessionId}, ${session.userId}) as active`.signal(
    opts.signal,
  );
  return rows[0]?.active === true;
}

/**
 * Whether an OAuth client's grant session is still live (nett.client_session_is_active, D-118): the
 * session exists, belongs to `userId` and to `clientId`, and has not reached its end time. MCP asks
 * for every OAuth access token, so a client's token stops working once the person's sessions end
 * (Sign out everywhere, account deletion), not up to an hour later when it expires. An id that is
 * not a UUID (GoTrue's client ids are) is false without asking. Throws when the database cannot
 * answer: MCP answers 503, never 401.
 */
export async function clientSessionIsActive(
  sql: Sql | TxSql,
  session: ClientSession,
  opts: SessionCheckOptions = {},
): Promise<boolean> {
  if (!isUuid(session.sessionId) || !isUuid(session.userId) || !isUuid(session.clientId)) return false;
  const rows = await sql<{ active: boolean }[]>`
    select nett.client_session_is_active(${session.sessionId}, ${session.userId}, ${session.clientId}) as active`.signal(
    opts.signal,
  );
  return rows[0]?.active === true;
}

/**
 * Whether the auth user still exists (nett.auth_user_exists). Deleting an account asks this after
 * Auth's delete instead of trusting Auth's answer, which can be lost on the way back (D-107). Throws
 * when the database cannot answer: the caller reads that as unknown, never as gone or still here.
 * `signal` withdraws the query, as for the session checks.
 */
export async function authUserExists(
  sql: Sql | TxSql,
  userId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<boolean> {
  if (!isUuid(userId)) throw new RangeError('authUserExists: invalid user id');
  const rows = await sql<{ present: boolean }[]>`
    select nett.auth_user_exists(${userId}) as present`.signal(opts.signal);
  const present = rows[0]?.present;
  if (typeof present !== 'boolean') throw new TypeError('authUserExists: no answer');
  return present;
}

/**
 * The id GoTrue names as the actor of every Admin API event (the secret key's service actor). No
 * auth user has it, so it must never be purged: that would erase every account's Admin API trail.
 */
const AUTH_SERVICE_ACTOR = '00000000-0000-0000-0000-000000000000';

/**
 * Removes Supabase Auth's audit log entries (auth.audit_log_entries) that name a deleted user: their
 * id, email and IP address, which nothing cascades (nett.purge_auth_audit). Refused while the user
 * still exists, and for Auth's service actor (the nil id), here and in the function itself. Returns
 * how many entries went. `signal` withdraws the query.
 */
export async function purgeAuthAuditLog(
  sql: Sql | TxSql,
  userId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<number> {
  if (!isUuid(userId)) throw new RangeError('purgeAuthAuditLog: invalid user id');
  if (userId.toLowerCase() === AUTH_SERVICE_ACTOR) {
    throw new RangeError('purgeAuthAuditLog: the nil id is Auth’s service actor, not a user');
  }
  const rows = await sql<{ removed: number }[]>`
    select nett.purge_auth_audit(${userId}) as removed`.signal(opts.signal);
  return rows[0]?.removed ?? 0;
}
