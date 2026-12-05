/**
 * Bearer authentication for the iPhone app (docs/ios/ARCHITECTURE.md §4.1).
 *
 * The app sends its Supabase Auth access token. It is verified like an MCP OAuth token
 * (packages/mcp/src/auth.ts, same jose options): the project JWKS, issuer `<SUPABASE>/auth/v1`,
 * audience `authenticated`, asymmetric algorithms only, `exp` + `sub` required, 5 s clock
 * tolerance. Then it must be a person's own sign-in, by the check the web session shares
 * (packages/server/src/platform/sign-in-claims.ts, D-111): refused are a `sub` that is not a UUID,
 * a token carrying `client_id` (an MCP OAuth client is not the app), an anonymous session, any role
 * but `authenticated` (and an audience without it, which jose has already refused).
 *
 * The JWKS being unreadable is not the user's fault: that is a 503 with Retry-After, never a 401,
 * so the app does not sign the user out during an Auth outage.
 */
import { errors as joseErrors, jwtVerify } from 'jose';
import type { JWTPayload, JWTVerifyGetKey } from 'jose';
import type { OAuthConfig } from '@nett/mcp/auth.ts';
import type { Actor } from '@nett/server/db.ts';
import { signInClaims } from '@nett/server/platform/sign-in-claims.ts';
import { APP_ACTOR_LABEL } from '@nett/server/app-actor.ts';
import { bearerToken } from '@nett/server/platform/tokens.ts';

/** Same shape as MCP's OAuth config; build it with `supabaseOAuth(issuer, jwksUrl)` from @nett/mcp. */
export type AppAuthConfig = OAuthConfig;

/**
 * The audit label of every call the app makes (I-005: actor type `web`, told apart by this). It
 * lives with the server, so the web's activity log reads it too.
 */
export { APP_ACTOR_LABEL } from '@nett/server/app-actor.ts';

export const ALGORITHMS = ['ES256', 'RS256', 'EdDSA'] as const;

/**
 * A verified token as the app API uses it: the actor every call runs and is audited as, and, as
 * their own fields, the user and the session the liveness check asks about (D-090, D-118). The
 * actor carries the same values today, for the audit log, but the session check never reads them
 * from there.
 */
export interface AppSignIn {
  actor: Actor;
  /** The token's verified `sub`, lowercased (signInClaims): whose session it must be. */
  userId: string;
  /** The token's `session_id` when it looks like one (signInClaims); none is signed out. */
  sessionId: string | undefined;
}

export type AppAuthResult =
  | ({ ok: true } & AppSignIn)
  | { ok: false; kind: 'unauthorized'; message: string }
  | { ok: false; kind: 'unavailable'; cause: KeySetUnavailableError };

/** Seconds the app should wait before retrying after a key-set outage (MCP uses the same). */
export const KEY_SET_RETRY_AFTER_SECONDS = 5;

const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
/** Longest access token accepted (Supabase's are well under 2 KB). */
const MAX_TOKEN_CHARS = 8192;

export const AUTH_MESSAGES = {
  missing: 'Sign in to Nett first.',
  invalid: 'Your session has ended. Sign in again.',
  notApp: 'This token is not a Nett sign-in.',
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
    // The message carries the cause, so the function's one log line says why.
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
    // (as MCP).
    throw error;
  }
}

/**
 * Checks the verified claims are a signed-in Nett user's own session (signInClaims): the app's
 * actor and the session to check, or the refusal in words. The session id, when it looks like one,
 * is also the audit actor id.
 */
export function appSignIn(payload: JWTPayload): AppSignIn | string {
  const signIn = signInClaims(payload);
  if (!signIn.ok) return signIn.refusal === 'invalid' ? AUTH_MESSAGES.invalid : AUTH_MESSAGES.notApp;
  return {
    actor: { type: 'web', userId: signIn.userId, id: signIn.sessionId, label: APP_ACTOR_LABEL },
    userId: signIn.userId,
    sessionId: signIn.sessionId,
  };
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
  const signIn = appSignIn(verified.payload);
  return typeof signIn === 'string' ? refuse(signIn) : { ok: true, ...signIn };
}
