/**
 * Runs before every page request and gives the response its Content-Security-Policy, with a nonce
 * made for this request alone (lib/security/headers.ts, D-159). Next reads the nonce from the
 * request's copy of the header and puts it on every script it renders.
 *
 * Nothing else happens here: the website has no session to read and no cookie to set.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isDevelopment } from '@/env';
import { contentSecurityPolicy, createNonce } from '@/lib/security/headers';

const HEADER = 'content-security-policy';

export function proxy(request: NextRequest): NextResponse {
  const policy = contentSecurityPolicy({ nonce: createNonce(), development: isDevelopment() });
  const headers = new Headers(request.headers);
  headers.set(HEADER, policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(HEADER, policy);
  return response;
}

export const config = {
  matcher: [
    {
      /*
       * Pages only. Not the tool reference as JSON (data: next.config.ts gives it a policy that
       * loads nothing), not Next's own files, and not the files in /public.
       */
      source:
        // oxlint-disable-next-line unicorn/prefer-string-raw -- Next reads the matcher statically: it must be a plain string
        '/((?!mcp/tools\\.json|_next/static|_next/image|institutions/|illustrations/|badges/|favicon\\.ico|icon\\.svg|robots\\.txt|sitemap\\.xml).*)',
      // A prefetch carries no document to protect.
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
