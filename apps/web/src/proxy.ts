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

/**
 * A Server Action call from the page (Next's client sends `Next-Action`), not a page load. Without
 * JavaScript a form posts no such header and gets the plain redirect.
 */
function isServerActionCall(request: NextRequest): boolean {
  return request.method === 'POST' && request.headers.has('next-action');
}

/**
 * Sends a Server Action call to `path` before it runs, the way Next answers an action that called
 * redirect(): 200 with `x-action-redirect` and no Location, so the action client loads `path` as a
 * whole page (Next 16's server-action-reducer). A 307 would make the browser post the action again
 * to `path`, which the client cannot read back: the error page (D-107). Covered by
 * proxy-signed-out.test.ts and e2e j26.
 */
function actionRedirectKeepingCookies(from: NextResponse, path: string): NextResponse {
  const target = new NextResponse(null, {
    status: 200,
    headers: { 'x-action-redirect': `${path};replace`, 'content-type': 'text/plain' },
  });
  for (const cookie of from.cookies.getAll()) target.cookies.set(cookie);
  return target;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/');
  if (uiFixturesEnabled()) {
    return isAdminPage ? new NextResponse(null, { status: 404 }) : NextResponse.next({ request });
  }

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
  const claims = data === null ? null : signInClaims(data.claims);
  const signedIn = claims?.ok === true;
  // The signed-in shell can start streaming before a page's data read. Refuse this route
  // before that point so someone without operator access receives an actual 404.
  if (isAdminPage) {
    const { adminPageAllowed } = await import('@/lib/server/admin-page');
    if (!(await adminPageAllowed(claims))) {
      return new NextResponse(null, { status: 404, headers: { 'cache-control': 'private, no-store' } });
    }
  }

  if (!signedIn && !isPublicPath(pathname)) {
    const signIn = signInPath(`${pathname}${search}`);
    return isServerActionCall(request)
      ? actionRedirectKeepingCookies(response, signIn)
      : redirectKeepingCookies(request, response, signIn);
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
