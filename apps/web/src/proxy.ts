/**
 * Runs before every page request: refreshes the Supabase session cookies (the @supabase/ssr
 * pattern) and sends signed-out visitors to /sign-in early. This is an optimistic check only;
 * every page and action re-verifies the session (lib/server/session.ts) before touching data.
 * Signed in means what the session check means by it, short of the database: a verified token that
 * is a person's own sign-in (signInClaims, D-111), so an MCP client's OAuth token is signed out
 * here too.
 */
import { signInClaims } from '@nett/server/platform/sign-in-claims.ts';
import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { publicEnv, uiFixturesEnabled } from '@/env';
import { isPublicPath, signInPath } from '@/lib/auth/paths';

function redirectKeepingCookies(request: NextRequest, from: NextResponse, path: string): NextResponse {
  const target = NextResponse.redirect(new URL(path, request.url));
  for (const cookie of from.cookies.getAll()) target.cookies.set(cookie);
  return target;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  if (uiFixturesEnabled()) return NextResponse.next({ request });

  const env = publicEnv();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet, headers) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
          for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
        },
      },
    },
  );

  // getClaims verifies the JWT (JWKS) and refreshes an expired session through setAll above.
  const { data } = await supabase.auth.getClaims();
  const signedIn = data !== null && signInClaims(data.claims).ok;
  const { pathname, search } = request.nextUrl;

  if (!signedIn && !isPublicPath(pathname)) {
    return redirectKeepingCookies(request, response, signInPath(`${pathname}${search}`));
  }
  if (signedIn && pathname === '/sign-in') return redirectKeepingCookies(request, response, '/');
  return response;
}

export const config = {
  matcher: [
    // Everything except API routes (platform builder, own auth), static assets, PWA files, the
    // signed iPhone Shortcut (public: it is added before the phone has a session), the bank logos
    // (public static files with their own lock-down headers, D-050) and .well-known files (Apple
    // fetches the app site association signed out).
    '/((?!api/|_next/static|_next/image|icons/|shortcuts/|institutions/|.well-known/|sw.js|manifest.webmanifest|favicon.ico|icon.svg|apple-icon.png|dev/receipt.svg).*)',
  ],
};
