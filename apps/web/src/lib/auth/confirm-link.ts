/**
 * /auth/confirm (D-102): where every auth email's link lands once the templates are Nett's own
 * (scripts/auth/email-templates.ts). Pure, safe in the browser and on the server.
 *
 * - A GET spends nothing and looks nothing up. The page is static: the same bytes for a live token
 *   hash, a made-up one or none, so a mail scanner, a prefetch or a guess learns nothing and uses
 *   nothing up (a hash is sha224(email + 6-digit code): answering differently would be an oracle).
 * - Only a tap verifies: the page calls a server action, which hands the hash to Supabase Auth's
 *   `verifyOtp` (throttled by Auth itself) with a client that keeps no session and writes no cookie.
 * - Then the same "Continue as <full address>" step as an email link today (D-046): the address
 *   Auth just verified, and one more tap posts the access token to /auth/continue/session, which
 *   ends that session and signs the browser in with a fresh one (login CSRF: the person can refuse).
 */

import { safeNextPath } from './paths.ts';

/** The `type` each email's link carries (LINK_TYPES in scripts/auth/email-templates.ts). */
export const CONFIRM_TYPES = ['email', 'recovery', 'invite', 'email_change'] as const;
export type ConfirmType = (typeof CONFIRM_TYPES)[number];

/**
 * GoTrue's token hash: sha224 as 56 hex digits, `pkce_` first when the email was asked for with
 * PKCE (as supabase-swift does by default). Anything else cannot be a live token: refused without
 * asking Auth.
 */
const TOKEN_HASH = /^(?:pkce_)?[0-9a-f]{56}$/u;

export function isConfirmType(value: unknown): value is ConfirmType {
  return typeof value === 'string' && (CONFIRM_TYPES as readonly string[]).includes(value);
}

export function isTokenHash(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_HASH.test(value);
}

/** What a link brought, read from the query string (`location.search`). */
export type ConfirmArrival =
  | { kind: 'link'; tokenHash: string; type: ConfirmType; next: string }
  /** Not a link any email of ours makes: said to be spent, with no call to Auth. */
  | { kind: 'broken'; next: string };

export function confirmArrival(search: string): ConfirmArrival {
  const query = new URLSearchParams(search);
  const next = safeNextPath(query.get('next'));
  const tokenHash = query.get('token_hash');
  const type = query.get('type');
  if (!isTokenHash(tokenHash) || !isConfirmType(type)) return { kind: 'broken', next };
  return { kind: 'link', tokenHash, type, next };
}

/** What the tap's verification came to. Never carries the refresh token: the swap needs none. */
export type ConfirmResult =
  /** Verified: the session's access token, and the address Auth reports, for "Continue as". */
  | { kind: 'tokens'; accessToken: string; account: string }
  /** An email change confirmed on this address, waiting for the other address's link. */
  | { kind: 'confirmed' }
  /** Used, expired or not a link of ours (`spent`), or Auth could not answer (`unavailable`). */
  | { kind: 'failed'; reason: 'spent' | 'unavailable' };

/** What `verifyOtp` gave back, as the adapter (lib/supabase/confirm-link.ts) reads it. */
export type Verified =
  | { kind: 'session'; accessToken: string; email: string | null }
  | { kind: 'no-session' }
  | { kind: 'refused' }
  | { kind: 'unavailable' };

export type VerifyTokenHash = (tokenHash: string, type: ConfirmType) => Promise<Verified>;

/**
 * Checks the shape first (a guess that cannot be a token never reaches Auth), then spends the
 * token through Auth. Values come from the browser, so they are checked here again.
 */
export async function confirmEmailLink(
  tokenHash: unknown,
  type: unknown,
  verify: VerifyTokenHash,
): Promise<ConfirmResult> {
  if (!isTokenHash(tokenHash) || !isConfirmType(type)) return { kind: 'failed', reason: 'spent' };
  const unanswered: Verified = { kind: 'unavailable' };
  const verified = await verify(tokenHash, type).catch(() => unanswered);
  switch (verified.kind) {
    case 'session': {
      return verified.email === null || verified.email === ''
        ? { kind: 'failed', reason: 'spent' }
        : { kind: 'tokens', accessToken: verified.accessToken, account: verified.email };
    }
    case 'no-session': {
      // Only an email change verifies without a session: its other address has yet to confirm.
      return type === 'email_change' ? { kind: 'confirmed' } : { kind: 'failed', reason: 'spent' };
    }
    case 'unavailable': {
      return { kind: 'failed', reason: 'unavailable' };
    }
    case 'refused': {
      // Used, expired, or never a token.
      return { kind: 'failed', reason: 'spent' };
    }
    default: {
      return { kind: 'failed', reason: 'spent' };
    }
  }
}

/** The ?error= code on /sign-in for a failed confirm. */
export function confirmErrorCode(reason: 'spent' | 'unavailable'): 'link-spent' | 'link-unavailable' {
  return reason === 'spent' ? 'link-spent' : 'link-unavailable';
}
