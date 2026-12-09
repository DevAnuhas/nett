/**
 * MCP bearer authentication (ARCHITECTURE.md §8.3, D-015). Two kinds of token:
 *
 * 1. Personal access tokens `nett_pat_…`: sha256 lookup (system.resolveAgentToken). Unknown,
 *    revoked and expired tokens all fail the same way.
 * 2. OAuth 2.1 access tokens issued by Supabase Auth's OAuth server: a JWT verified against the
 *    project JWKS (signature, issuer, audience `authenticated`, expiry, a `client_id` claim), then
 *    its session must still be live and be this user's grant session for this client
 *    (system.clientSessionIsActive, D-118), then the user's active Nett grant for that client
 *    decides the scope. A plain Supabase session JWT (no client_id) is not an MCP credential.
 *
 * The session check closes what D-090 closed for the app: an access token outlives its session by
 * up to an hour, so after Sign out everywhere or account deletion a client's token kept working
 * until it expired. An ended session gets the same answer as an expired token. Personal access
 * tokens have no session and are not asked.
 *
 * When the key set itself cannot be read (Auth down or slow, a non-200, junk, a malformed set),
 * or the database cannot say whether the session is live (an error, or no answer within
 * SESSION_CHECK_TIMEOUT_MS, shared with the app API in packages/server/src/system.ts), the token
 * can be checked neither way: that is `unavailable` (the adapter answers 503 with Retry-After),
 * never `invalid_token`, which would make an MCP client drop or re-authorise a connection that is
 * fine. A lost answer never reads as "still live" either.
 */
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { system, withinDeadline } from '@nett/server';
import type { Sql } from '@nett/server';
import { AgentPrincipal } from './call.ts';

export interface OAuthConfig {
  /** Token issuer, e.g. https://<ref>.supabase.co/auth/v1 */
  issuer: string;
  /** Supabase access tokens carry aud 'authenticated'. */
  audience: string;
  /** Key set: createRemoteJWKSet(<issuer>/.well-known/jwks.json) in production. */
  jwks: JWTVerifyGetKey;
}

/**
 * OAuth config for Supabase Auth access tokens. `issuer` is the public auth URL tokens carry
 * (https://<ref>.supabase.co/auth/v1); `jwksUrl` may differ when the function reaches Auth through
 * an internal URL (local stack: http://kong:8000/auth/v1/.well-known/jwks.json).
 */
export function supabaseOAuth(issuer: string, jwksUrl = `${issuer}/.well-known/jwks.json`): OAuthConfig {
  return { issuer, audience: 'authenticated', jwks: createRemoteJWKSet(new URL(jwksUrl)) };
}

export interface AuthConfig {
  sql: Sql;
  /** Null disables OAuth (personal access tokens only). */
  oauth: OAuthConfig | null;
  /** The session check's deadline; system.SESSION_CHECK_TIMEOUT_MS (shared with the app API) when left out. */
  sessionCheckTimeoutMs?: number;
  readOnlyLookup?: boolean;
}

/** error null = no credential presented (RFC 6750: challenge without an error code). */
export interface AuthRefused {
  ok: false;
  error: 'invalid_token' | 'invalid_request' | null;
  description: string;
}

/**
 * The credential could not be checked just now (the key set is unreadable, or the database could not
 * say whether the session is live): retry, it may be fine.
 */
export interface AuthUnavailable {
  ok: false;
  error: 'unavailable';
  description: string;
  retryAfterSeconds: number;
  /** What failed, for the log: set when the session check could not be made, never sent to the client. */
  cause?: unknown;
}

export type AuthResult = { ok: true; principal: AgentPrincipal } | AuthRefused | AuthUnavailable;

/** Seconds a client should wait before retrying after a key-set outage or a session check that failed. */
export const KEY_SET_RETRY_AFTER_SECONDS = 5;

const UNAVAILABLE: AuthUnavailable = {
  ok: false,
  error: 'unavailable',
  description: 'Nett could not check the access token just now. Try again in a few seconds.',
  retryAfterSeconds: KEY_SET_RETRY_AFTER_SECONDS,
};

/**
 * jose's codes for a key set that could not be read: a non-200 or non-JSON answer
 * (ERR_JOSE_GENERIC), a timeout, a set that is not a valid JWKS. A token's own problems (no key
 * for its kid, an algorithm the set does not offer) have other codes and stay invalid_token.
 */
const KEY_SET_OUTAGE_CODES: ReadonlySet<string> = new Set([
  'ERR_JOSE_GENERIC',
  'ERR_JWKS_TIMEOUT',
  'ERR_JWKS_INVALID',
]);

/** Thrown by the guarded key set when it cannot be read, so it is not taken for a bad token. */
class KeySetUnavailableError extends Error {
  constructor(cause: unknown) {
    super('the key set could not be read', { cause });
    this.name = 'KeySetUnavailableError';
  }
}

/** True for a failure to read the key set: a jose outage code, or fetch itself failing (a TypeError). */
function isKeySetOutage(error: unknown): boolean {
  if (error instanceof joseErrors.JOSEError) return KEY_SET_OUTAGE_CODES.has(error.code);
  return error instanceof TypeError;
}

/**
 * The key set, with its read failures marked. Only errors thrown while getting a key are looked at,
 * so a bad signature, claim, issuer, audience or expiry can never pass for an outage.
 */
function guardedKeySet(jwks: JWTVerifyGetKey): JWTVerifyGetKey {
  return async (header, token) => {
    try {
      return await jwks(header, token);
    } catch (error) {
      if (isKeySetOutage(error)) throw new KeySetUnavailableError(error);
      throw error;
    }
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const INVALID = 'The access token is invalid, revoked or expired.';

function fail(error: AuthRefused['error'], description: string): AuthRefused {
  return { ok: false, error, description };
}

async function patPrincipal(config: AuthConfig, token: string): Promise<AuthResult> {
  const resolved = await system.resolveAgentToken(config.sql, token, { readOnly: config.readOnlyLookup });
  if (resolved === null) return fail('invalid_token', INVALID);
  return {
    ok: true,
    principal: new AgentPrincipal(
      { type: 'agent_token', userId: resolved.userId, id: resolved.tokenId, label: resolved.tokenName },
      resolved.scope,
    ),
  };
}

type Verified =
  | { kind: 'verified'; payload: Record<string, unknown> }
  | { kind: 'invalid' }
  | { kind: 'unavailable' };

/** Verified claims; `invalid` when the JWT fails verification, `unavailable` when the key set does. */
async function verifiedClaims(oauth: OAuthConfig, token: string): Promise<Verified> {
  try {
    const verified = await jwtVerify(token, guardedKeySet(oauth.jwks), {
      issuer: oauth.issuer,
      audience: oauth.audience,
      // Asymmetric only: a shared-secret (HS*) token is never accepted, whatever its header says.
      algorithms: ['ES256', 'RS256', 'EdDSA'],
      requiredClaims: ['exp', 'sub'],
      clockTolerance: 5,
    });
    return { kind: 'verified', payload: verified.payload };
  } catch (error) {
    if (error instanceof KeySetUnavailableError) return { kind: 'unavailable' };
    if (error instanceof joseErrors.JOSEError) return { kind: 'invalid' };
    throw error;
  }
}

type SessionAnswer = { kind: 'live' } | { kind: 'ended' } | { kind: 'unknown'; cause: unknown };

/**
 * Whether the token's session is this user's live grant session for this client. A token naming no
 * session is ended (GoTrue's always name one). An error, or no answer before the deadline, is
 * unknown: never read as live, never as ended. The deadline races the query (withinDeadline), so it
 * answers even when the database goes silent with the query on the wire, where postgres.js doesn't
 * act on the abort signal; the signal still withdraws a query that is waiting for a connection.
 */
async function clientSessionAnswer(
  config: AuthConfig,
  token: { userId: string; sessionId: unknown; clientId: string },
): Promise<SessionAnswer> {
  if (typeof token.sessionId !== 'string') return { kind: 'ended' };
  const deadline = config.sessionCheckTimeoutMs ?? system.SESSION_CHECK_TIMEOUT_MS;
  const session = { userId: token.userId, sessionId: token.sessionId, clientId: token.clientId };
  try {
    const live = await withinDeadline(
      async (signal) => system.clientSessionIsActive(config.sql, session, { signal }),
      deadline,
    );
    return live ? { kind: 'live' } : { kind: 'ended' };
  } catch (error) {
    return { kind: 'unknown', cause: error };
  }
}

async function oauthPrincipal(config: AuthConfig, oauth: OAuthConfig, token: string): Promise<AuthResult> {
  const verified = await verifiedClaims(oauth, token);
  if (verified.kind === 'unavailable') return UNAVAILABLE;
  if (verified.kind === 'invalid') return fail('invalid_token', INVALID);
  const { payload } = verified;
  const { sub } = payload;
  const clientId: unknown = payload.client_id;
  if (typeof sub !== 'string' || !UUID.test(sub)) return fail('invalid_token', INVALID);
  if (typeof clientId !== 'string' || clientId.length === 0) {
    return fail('invalid_token', 'This is not an OAuth access token for an MCP client.');
  }
  if (payload.role !== undefined && payload.role !== 'authenticated') return fail('invalid_token', INVALID);
  const userId = sub.toLowerCase();
  // Before the grant: an ended session is refused before anything is read or marked as used.
  const session = await clientSessionAnswer(config, { userId, sessionId: payload.session_id, clientId });
  if (session.kind === 'unknown') return { ...UNAVAILABLE, cause: session.cause };
  if (session.kind === 'ended') return fail('invalid_token', INVALID);
  const grant = await system.resolveOAuthGrant(config.sql, userId, clientId, {
    readOnly: config.readOnlyLookup,
  });
  if (grant === null) {
    return fail(
      'invalid_token',
      'No active Nett grant for this client. Connect it again to choose its access.',
    );
  }
  return {
    ok: true,
    principal: new AgentPrincipal(
      { type: 'oauth', userId, id: clientId, label: grant.clientName ?? clientId },
      grant.scope,
    ),
  };
}

/** Authenticates the bearer credential of an MCP request. */
export async function authenticate(token: string | null, config: AuthConfig): Promise<AuthResult> {
  if (token === null) return fail(null, 'Authentication required.');
  if (token.startsWith('nett_pat_')) return patPrincipal(config, token);
  if (config.oauth !== null && JWT_SHAPE.test(token)) return oauthPrincipal(config, config.oauth, token);
  return fail('invalid_token', INVALID);
}
