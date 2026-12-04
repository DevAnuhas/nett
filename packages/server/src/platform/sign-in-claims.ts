/**
 * Whether a verified Supabase access token is a person's own sign-in (D-111). Read only after the
 * signature has been checked (jose in the app API, getClaims on the web): this reads claims and
 * verifies nothing.
 *
 * Supabase Auth signs every access token with the same project keys, issuer, `aud: authenticated`
 * and `role: authenticated`, and gives each a live `session_id`. That includes the tokens its OAuth
 * 2.1 server issues to a connected MCP client, even one granted only `read`. Only the claims tell
 * them apart: an OAuth client's token carries `client_id` (also `scope`, and an `amr` method
 * `oauth_provider/…`), and Auth never refreshes one into a token without it.
 *
 * The web session (apps/web lib/server/session.ts, proxy.ts, the email-link Continue) and the app
 * API (packages/app-api/src/auth.ts) take only a person's sign-in, through this. MCP takes the
 * opposite credential (an OAuth client's token with a Nett grant, or a PAT: packages/mcp/src/auth.ts)
 * and does not use it.
 *
 * Refused, in this order (the order decides which refusal a token with several faults gets):
 * a `sub` that is not a UUID (`invalid`); then, as `not_sign_in`, any `client_id` at all, an
 * anonymous user, a role other than `authenticated`, an audience without `authenticated`.
 * Pure: Node and Deno.
 */
import { isUuid } from './validate.ts';

/** The audience and role of a signed-in user's access token. */
export const SIGNED_IN = 'authenticated';

/** Longest session id kept (it becomes the audit actor id); a longer one is dropped, not trusted. */
const MAX_SESSION_ID_CHARS = 100;

export type SignInClaims =
  | {
      ok: true;
      /** The user, lowercased. */
      userId: string;
      /** The auth.sessions row the token belongs to, when the token names one. */
      sessionId: string | undefined;
      email: string | null;
    }
  /** `invalid`: no usable user id. `not_sign_in`: a well-formed token that is not a person's sign-in. */
  | { ok: false; refusal: 'invalid' | 'not_sign_in' };

const NOT_SIGN_IN: SignInClaims = { ok: false, refusal: 'not_sign_in' };

function hasSignedInAudience(aud: unknown): boolean {
  if (typeof aud === 'string') return aud === SIGNED_IN;
  return Array.isArray(aud) && aud.includes(SIGNED_IN);
}

function sessionIdOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SESSION_ID_CHARS
    ? value
    : undefined;
}

/** Checks verified claims are a signed-in person's own session, never an OAuth client's. */
export function signInClaims(claims: Readonly<Record<string, unknown>>): SignInClaims {
  const { sub } = claims;
  if (!isUuid(sub)) return { ok: false, refusal: 'invalid' };
  if (claims.client_id !== undefined) return NOT_SIGN_IN;
  if (claims.is_anonymous === true) return NOT_SIGN_IN;
  if (claims.role !== SIGNED_IN) return NOT_SIGN_IN;
  if (!hasSignedInAudience(claims.aud)) return NOT_SIGN_IN;
  return {
    ok: true,
    userId: sub.toLowerCase(),
    sessionId: sessionIdOf(claims.session_id),
    email: typeof claims.email === 'string' ? claims.email : null,
  };
}
