/**
 * POST /auth/continue/session: the email link's landing page (/auth/continue) posts the two session
 * tokens it read from the URL fragment; this signs the browser in (D-046 as amended).
 *
 * - Only from this site: the Origin must be this site's, so another site cannot sign a visitor into
 *   an account of its choosing (login CSRF).
 * - Supabase Auth verifies the tokens (setSession asks it for the user), and the session cookies
 *   are written onto the redirect itself.
 * - Then the passkey offer for that session, and on to a safe `next`. Tokens are never logged.
 * - Anything missing or refused: /sign-in?error=link-spent, which says what to do instead.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import type { CookieOptions } from '@supabase/ssr';
import { MAX_TOKEN_LENGTH } from './link-arrival.ts';
import { passkeyOfferCookie } from './passkey-offer-server.ts';
import { safeNextPath } from './paths.ts';

/** Cookies as @supabase/ssr reads and writes them, bound to this request and its response. */
export interface SessionCookieJar {
  getAll: () => { name: string; value: string }[];
  setAll: (cookies: { name: string; value: string; options: CookieOptions }[]) => void;
}

export interface LinkSessionAuth {
  /** Has Supabase Auth verify the tokens and writes the session through the jar: the access token, or null. */
  setSession: (tokens: { accessToken: string; refreshToken: string }) => Promise<string | null>;
}

/** This site's origin as the browser sees it (a proxy reports it in the forwarded headers). */
function siteOrigin(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
  const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(/:$/u, '');
  return `${proto}://${host}`;
}

function fromThisSite(origin: string | null, site: string): boolean {
  if (origin === null) return false;
  try {
    return new URL(origin).origin === new URL(site).origin;
  } catch {
    return false;
  }
}

function token(value: FormDataEntryValue | null): string | null {
  return typeof value === 'string' && value !== '' && value.length <= MAX_TOKEN_LENGTH ? value : null;
}

function noStore(response: NextResponse): NextResponse {
  response.headers.set('cache-control', 'no-store');
  return response;
}

async function formOf(request: NextRequest): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

/**
 * Supabase's verdict: the access token, or null. supabase-js throws, rather than returns an error,
 * on a token whose parts are not JSON, and its message quotes the decoded text: such a token is
 * refused like any other, never rethrown (a 500, logged with that text).
 */
async function verified(
  auth: LinkSessionAuth,
  tokens: { accessToken: string; refreshToken: string },
): Promise<string | null> {
  try {
    return await auth.setSession(tokens);
  } catch {
    return null;
  }
}

export async function continueWithLink(
  request: NextRequest,
  authFor: (jar: SessionCookieJar) => LinkSessionAuth,
): Promise<NextResponse> {
  const site = siteOrigin(request);
  if (!fromThisSite(request.headers.get('origin'), site)) {
    return noStore(new NextResponse('Forbidden', { status: 403 }));
  }
  const spent = (): NextResponse =>
    noStore(NextResponse.redirect(new URL('/sign-in?error=link-spent', site), 303));
  const form = await formOf(request);
  const accessToken = token(form?.get('access_token') ?? null);
  const refreshToken = token(form?.get('refresh_token') ?? null);
  if (accessToken === null || refreshToken === null) return spent();
  const asked = form?.get('next') ?? null;
  const next = safeNextPath(typeof asked === 'string' ? asked : null);
  const response = NextResponse.redirect(new URL(next, site), 303);
  const jar: SessionCookieJar = {
    getAll: () => request.cookies.getAll(),
    setAll: (cookies) => {
      for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
    },
  };
  const session = await verified(authFor(jar), { accessToken, refreshToken });
  // A refused session may have written nothing or half: a fresh redirect carries no cookie.
  if (session === null) return spent();
  const offer = passkeyOfferCookie(session);
  if (offer !== null) response.cookies.set(offer.name, offer.value, offer.options);
  return noStore(response);
}
