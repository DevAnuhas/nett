/**
 * POST /auth/confirm/session: nett's own email-link page (/auth/confirm?token_hash=…) posts the
 * token hash when the person taps "Continue as …" (D-046 as amended). Only then is the one-time
 * token verified, so a GET (a mail scanner, or a link someone else sent) neither signs anyone in
 * nor uses the token up, and the page has named the account first (login CSRF).
 *
 * - Only from this site, a small plain form (lib/auth/link-post.ts).
 * - A well-formed hash and an email-link type, or the spent page without asking Auth.
 * - verifyOtp writes the new session's cookies onto the redirect; then the passkey offer, `next`.
 *
 * No demo check: a demo token hash never leaves the server (demo sign-in verifies it at once).
 */
import 'server-only';
import type { NextRequest, NextResponse } from 'next/server';
import { isSignInTokenHash } from '@nett/server/system.ts';
import { handleLinkPost } from './link-post.ts';
import type { SessionCookieJar } from './link-post.ts';
import { parseEmailOtpType } from './paths.ts';
import type { EmailOtpTypeName } from './paths.ts';

/** Supabase Auth, as the handler uses it (lib/supabase/link-session.ts). */
export interface TokenHashSignIn {
  /** Verifies (uses up) the token, the session's cookies written through `jar`: its access token, or null. */
  verify: (tokenHash: string, type: EmailOtpTypeName, jar: SessionCookieJar) => Promise<string | null>;
}

export async function confirmWithTokenHash(
  request: NextRequest,
  auth: TokenHashSignIn,
): Promise<NextResponse> {
  return handleLinkPost(request, async ({ form, spent, signIn }) => {
    const tokenHash = form?.get('token_hash') ?? '';
    const type = parseEmailOtpType(form?.get('type') ?? null);
    if (!isSignInTokenHash(tokenHash) || type === null) return spent();
    return signIn(async (jar) => auth.verify(tokenHash, type, jar));
  });
}
