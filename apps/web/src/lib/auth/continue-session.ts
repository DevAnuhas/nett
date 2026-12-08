/**
 * POST /auth/continue/session: the email link's landing page (/auth/continue) posts the access
 * token it read from the URL fragment; this signs the browser in (D-046 as amended).
 *
 * - Only from this site: the Origin must be this site's, so another site cannot sign a visitor into
 *   an account of its choosing (login CSRF). Only a small plain form is read (lib/auth/link-post.ts).
 * - The link's session never becomes the browser's. Its tokens sat in a URL, so the browser's
 *   history, a mail scanner's log or a proxy may keep them. Supabase Auth verifies the access token
 *   (/user), the link's session is ended (its refresh token stops working), and a fresh session
 *   minted on the server, whose tokens were never in any URL, is written onto the redirect.
 * - Login CSRF through the page itself: anyone can send someone a /auth/continue link carrying a
 *   session for an account of their own, and the tap comes from this site. The page shows whose
 *   account it is (lib/auth/link-account.ts), and only a person's own sign-in (never an MCP
 *   client's OAuth token, which Auth's /user also answers for: D-111) that an email link made
 *   minutes ago (`amr` otp), for the user Auth reports, and not the demo workspace (anyone can hold
 *   a fresh demo session) is accepted. A refused session is ended too.
 * - Then the passkey offer for the fresh session, and on to a safe `next`. Tokens are never logged.
 * - Anything missing or refused: /sign-in?error=link-spent (keeping `next`), which says what to do.
 */
import 'server-only';
import { signInClaims } from '@nett/server/platform/sign-in-claims.ts';
import type { NextRequest, NextResponse } from 'next/server';
import { freshEmailSignIn, unverifiedClaims } from './link-account.ts';
import { MAX_TOKEN_LENGTH } from './link-arrival.ts';
import { handleLinkPost, refusedOnThrow } from './link-post.ts';
import type { SessionCookieJar } from './link-post.ts';

export type { SessionCookieJar } from './link-post.ts';

/** The account an email link signs into, as Supabase Auth reports it. */
export interface LinkUser {
  id: string;
  email: string;
}

/** Supabase Auth, as the handler uses it (lib/supabase/link-session.ts). */
export interface LinkSignIn {
  /** The user Auth says this access token belongs to (its own /user check), or null when refused. */
  userOf: (accessToken: string) => Promise<LinkUser | null>;
  /** Ends the link's session: its refresh token stops working. False when Auth did not confirm it. */
  revoke: (accessToken: string) => Promise<boolean>;
  /** Whether the account is the shared demo workspace (profiles.is_demo). */
  isDemo: (userId: string) => Promise<boolean>;
  /** A brand-new session for `user`, its cookies written through `jar`: its access token, or null. */
  startSession: (user: LinkUser, jar: SessionCookieJar) => Promise<string | null>;
}

/**
 * The verified token is a person's own sign-in (signInClaims), whose session came from an email link
 * minutes ago, for the user Auth reported.
 */
function fromRecentEmailLink(verifiedToken: string, user: LinkUser, now: Date): boolean {
  const claims = unverifiedClaims(verifiedToken);
  if (claims === null || !signInClaims(claims).ok) return false;
  return claims.sub === user.id && freshEmailSignIn(claims, now);
}

function token(value: string | null): string | null {
  return value !== null && value !== '' && value.length <= MAX_TOKEN_LENGTH ? value : null;
}

export async function continueWithLink(
  request: NextRequest,
  auth: LinkSignIn,
  now: Date,
): Promise<NextResponse> {
  return handleLinkPost(request, async ({ form, spent, signIn }) => {
    const linkToken = token(form?.get('access_token') ?? null);
    if (linkToken === null) return spent();
    const user = await refusedOnThrow(async () => auth.userOf(linkToken), null);
    if (user === null) return spent();
    // Ended first, whatever comes next: if Auth cannot end it, nobody is signed in with it alive.
    if (!(await refusedOnThrow(async () => auth.revoke(linkToken), false))) return spent();
    // Auth verified the token above, so its claims can be trusted from here on.
    if (!fromRecentEmailLink(linkToken, user, now)) return spent();
    if (await refusedOnThrow(async () => auth.isDemo(user.id), true)) return spent();
    return signIn(async (jar) => auth.startSession(user, jar));
  });
}
