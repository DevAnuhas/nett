/**
 * Bearer authentication for the iPhone app (docs/ios/ARCHITECTURE.md §4.1).
 *
 * The app sends its Supabase Auth access token. It is verified like an MCP OAuth token
 * (packages/mcp/src/auth.ts, same jose options): the project JWKS, issuer `<SUPABASE>/auth/v1`,
 * audience `authenticated`, asymmetric algorithms only, `exp` + `sub` required, 5 s clock
 * tolerance. Then refused: a token carrying `client_id` (an MCP OAuth client is not the app), an
 * anonymous session, any role but `authenticated`, a `sub` that is not a UUID.
 *
 * The JWKS being unreachable is not the user's fault: that is a 500, never a 401, so the app does
 * not sign the user out during an Auth outage.
 */
import { errors as joseErrors, jwtVerify } from 'jose';
import type { JWTPayload } from 'jose';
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
  | { ok: false; kind: 'unavailable' };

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
 * JWKS failures that are infrastructure, not a bad token. jose throws a bare `JOSEError`
 * (`ERR_JOSE_GENERIC`) only when the key set answers non-200 or is not JSON (a 5xx or 429 from
 * Auth): that must read as an outage, or every phone would be signed out by an Auth blip.
 */
function isKeySetOutage(error: unknown): boolean {
  return (
    error instanceof joseErrors.JWKSTimeout ||
    error instanceof joseErrors.JWKSInvalid ||
    error instanceof joseErrors.JWKSMultipleMatchingKeys ||
    (error instanceof joseErrors.JOSEError && error.code === 'ERR_JOSE_GENERIC')
  );
}

type Verified = { ok: true; payload: JWTPayload } | { ok: false; outage: boolean };

async function verify(config: AppAuthConfig, token: string): Promise<Verified> {
  try {
    const { payload } = await jwtVerify(token, config.jwks, {
      issuer: config.issuer,
      audience: config.audience,
      // Asymmetric only: a shared-secret (HS*) token is never accepted, whatever its header says.
      algorithms: [...ALGORITHMS],
      requiredClaims: ['exp', 'sub'],
      clockTolerance: 5,
    });
    return { ok: true, payload };
  } catch (error) {
    if (isKeySetOutage(error)) return { ok: false, outage: true };
    if (error instanceof joseErrors.JOSEError) return { ok: false, outage: false };
    // Anything else (a network error fetching the key set, a bug) is not the token's fault.
    return { ok: false, outage: true };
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
    return verified.outage ? { ok: false, kind: 'unavailable' } : refuse(AUTH_MESSAGES.invalid);
  }
  const actor = actorFromClaims(verified.payload);
  return typeof actor === 'string' ? refuse(actor) : { ok: true, actor };
}
