/**
 * What an email sign-in link brought to /auth/continue (D-046 as amended). Pure, safe in the browser.
 *
 * The email's link goes to Supabase's /verify, which spends the one-time token and redirects here
 * with the session tokens in the URL fragment (the implicit flow: works in any browser, unlike PKCE,
 * whose code needs the verifier the asking browser stored). An error, or no tokens at all, means the
 * token was spent before this browser got it: opened already, expired, or fetched by a mail
 * scanner.
 */

import { isEmailAddress } from './inputs.ts';
import { unverifiedClaims } from './link-account.ts';

export type LinkFailure =
  /** The link cannot finish in this browser (a PKCE link opened away from where it was asked). */
  | 'here'
  /** The one-time token was used or expired before this visit. */
  | 'spent';

/**
 * Only the access token is kept: the refresh token never leaves the fragment (it is not needed).
 * `account` is the full email address of the account the tap signs into, read from the token
 * unverified, for display only: a link someone else sent shows their address, so the person can
 * refuse it. (A masked address, "o•••@gmail.com", was beaten by any same-letter address.)
 */
export type LinkArrival =
  | { kind: 'tokens'; accessToken: string; account: string }
  | { kind: 'failed'; reason: LinkFailure };

/** Longer than any real access or refresh token: refused rather than posted. */
export const MAX_TOKEN_LENGTH = 8192;

function params(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

function usable(value: string | null): value is string {
  return value !== null && value !== '' && value.length <= MAX_TOKEN_LENGTH;
}

/**
 * Reads the tokens from the fragment (`location.hash`). Anything else, an error Supabase redirected
 * with or no tokens at all, means the one-time token was spent before this visit.
 */
export function linkArrival(hash: string): LinkArrival {
  const fragment = params(hash);
  const accessToken = fragment.get('access_token');
  const refreshToken = fragment.get('refresh_token');
  if (!usable(accessToken) || !usable(refreshToken)) return { kind: 'failed', reason: 'spent' };
  const email = unverifiedClaims(accessToken)?.email;
  if (typeof email !== 'string' || !isEmailAddress(email)) return { kind: 'failed', reason: 'spent' };
  return { kind: 'tokens', accessToken, account: email };
}

/** The ?error= code on /sign-in for a failed link. */
export function linkErrorCode(reason: LinkFailure): 'link-here' | 'link-spent' {
  return reason === 'here' ? 'link-here' : 'link-spent';
}
