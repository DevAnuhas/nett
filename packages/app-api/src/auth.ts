/**
 * Bearer authentication for the iPhone app (docs/ios/ARCHITECTURE.md §4.1).
 *
 * The app sends its Supabase Auth access token. It is verified like an MCP OAuth token
 * (packages/mcp/src/auth.ts, same jose options): the project JWKS, issuer `<SUPABASE>/auth/v1`,
 * audience `authenticated`, asymmetric algorithms only, `exp` + `sub` required, 5 s clock
 * tolerance. Then refused: a token carrying `client_id` (an MCP OAuth client is not the app), an
 * anonymous session, any role but `authenticated`, a `sub` that is not a UUID.
 *
 * The JWKS being unreadable is not the user's fault: that is a 503 with Retry-After, never a 401,
 * so the app does not sign the user out during an Auth outage.
 */
import { errors as joseErrors, jwtVerify } from 'jose';
import type { JWTPayload, JWTVerifyGetKey } from 'jose';
import type { OAuthConfig } from '@nett/mcp/auth.ts';
import type { Actor } from '@nett/server/db.ts';
import { bearerToken } from '@nett/server/platform/tokens.ts';

/** Same shape as MCP's OAuth config; build it with `supabaseOAuth(issuer, jwksUrl)` from @nett/mcp. */
export type AppAuthConfig = OAuthConfig;

/** The audit label of every call the app makes (I-005: actor type `web`, told apart by this). */
export const APP_ACTOR_LABEL = 'nett for iPhone';

export const ALGORITHMS = ['ES256', 'RS256', 'EdDSA'] as const;

export type AppAuthResult =
  | { ok: true; actor: Actor }
  | { ok: false; kind: 'unauthorized'; message: string }
  | { ok: false; kind: 'unavailable'; cause: KeySetUnavailableError };

/** Seconds the app should wait before retrying after a key-set outage (MCP uses the same). */
export const KEY_SET_RETRY_AFTER_SECONDS = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
/** Longest access token accepted (Supabase's are well under 2 KB). */
const MAX_TOKEN_CHARS = 8192;

export const AUTH_MESSAGES = {
  missing: 'Sign in to nett first.',
  invalid: 'Your session has ended. Sign in again.',
  notApp: 'This token is not a nett sign-in.',
} as const;

function refuse(message: string): AppAuthResult {
  return { ok: false, kind: 'unauthorized', message };
}

/**
 * jose's codes for a key set that could not be read: a non-200 or non-JSON answer
 * (ERR_JOSE_GENERIC, e.g. a 5xx or 429 from Auth), a timeout, a set that is not a valid JWKS.
 * A token's own problems (no key for its kid, several keys for a token without kid, an algorithm
 * the set does not offer) have other codes and stay a 401. Same rule as MCP (D-059,
 * packages/mcp/src/auth.ts `guardedKeySet`, which is not exported; keep the two in step).
 */
const KEY_SET_OUTAGE_CODES: ReadonlySet<string> = new Set([
  'ERR_JOSE_GENERIC',
  'ERR_JWKS_TIMEOUT',
  'ERR_JWKS_INVALID',
]);

/** What made the key set unreadable, for the log line: jose's code and words, or fetch's error. */
function describeCause(cause: unknown): string {
  if (cause instanceof joseErrors.JOSEError) return `${cause.code}: ${cause.message}`;
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`;
  return 'unknown cause';
}

/** Thrown by the guarded key set when it cannot be read, so it is never taken for a bad token. */
export class KeySetUnavailableError extends Error {
  constructor(cause: unknown) {
    // The message carries the cause, so the function's one log line says why (review-20).
    super(`the key set could not be read (${describeCause(cause)})`, { cause });
    this.name = 'KeySetUnavailableError';
  }
}

/** True for a failure to read the key set: a jose outage code, or fetch itself failing (a TypeError). */
function isKeySetOutage(error: unknown): boolean {
  if (error instanceof joseErrors.JOSEError) return KEY_SET_OUTAGE_CODES.has(error.code);
  return error instanceof TypeError;
}

/**
 * The key set, with its read failures marked. Only errors thrown while getting a key are looked
 * at, so nothing about the token itself (a forged header included) can pass for an outage.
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

type Verified = { ok: true; payload: JWTPayload } | { ok: false; outage: KeySetUnavailableError | null };

async function verify(config: AppAuthConfig, token: string): Promise<Verified> {
  try {
    const { payload } = await jwtVerify(token, guardedKeySet(config.jwks), {
      issuer: config.issuer,
      audience: config.audience,
      // Asymmetric only: a shared-secret (HS*) token is never accepted, whatever its header says.
      algorithms: [...ALGORITHMS],
      requiredClaims: ['exp', 'sub'],
      clockTolerance: 5,
    });
    return { ok: true, payload };
  } catch (error) {
    // Only the key set failing is an outage; what jose finds wrong with the token is a 401.
    if (error instanceof KeySetUnavailableError) return { ok: false, outage: error };
    if (error instanceof joseErrors.JOSEError) return { ok: false, outage: null };
    // Anything else is a bug or a library failure, not the token's fault: a 500, never a sign-out
    // (as MCP, review-20).
    throw error;
  }
}

/** Session id claim, when it looks like one (it becomes the audit actor id). */
function sessionId(payload: JWTPayload): string | undefined {
  const value: unknown = payload.session_id;
  return typeof value === 'string' && value.length > 0 && value.length <= 100 ? value : undefined;
}

/** Checks the verified claims are a signed-in nett user's own session. */
export function actorFromClaims(payload: JWTPayload): Actor | string {
  const { sub } = payload;
  if (typeof sub !== 'string' || !UUID.test(sub)) return AUTH_MESSAGES.invalid;
  if (payload.client_id !== undefined) return AUTH_MESSAGES.notApp;
  if (payload.is_anonymous === true) return AUTH_MESSAGES.notApp;
  if (payload.role !== 'authenticated') return AUTH_MESSAGES.notApp;
  return { type: 'web', userId: sub.toLowerCase(), id: sessionId(payload), label: APP_ACTOR_LABEL };
}

/** Authenticates the `Authorization` header of an app API request. */
export async function authenticateApp(header: string | null, config: AppAuthConfig): Promise<AppAuthResult> {
  const token = bearerToken(header);
  if (token === null) return refuse(AUTH_MESSAGES.missing);
  if (token.length > MAX_TOKEN_CHARS || !JWT_SHAPE.test(token)) return refuse(AUTH_MESSAGES.invalid);
  const verified = await verify(config, token);
  if (!verified.ok) {
    return verified.outage === null
      ? refuse(AUTH_MESSAGES.invalid)
      : { ok: false, kind: 'unavailable', cause: verified.outage };
  }
  const actor = actorFromClaims(verified.payload);
  return typeof actor === 'string' ? refuse(actor) : { ok: true, actor };
}
