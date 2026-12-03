/**
 * PKCE email link landing (links sent before D-046's amendment may still sit in an inbox): exchanges
 * the code for a session where this browser holds the code verifier, offers a passkey, continues to
 * `next`. Elsewhere (another browser, a mail app's own) the verifier is missing: say so, and what to
 * do. New links land on /auth/continue instead, which works in any browser.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isAuthPKCECodeVerifierMissingError } from '@supabase/supabase-js';
import { linkErrorCode } from '@/lib/auth/link-arrival';
import { offerPasskey } from '@/lib/auth/passkey-offer-server';
import { safeNextPath } from '@/lib/auth/paths';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const next = safeNextPath(searchParams.get('next'));
  if (code === null || code === '') {
    // Supabase redirected with an error (used or expired), or nothing arrived: spent before now.
    return NextResponse.redirect(new URL(`/sign-in?error=${linkErrorCode('spent')}`, origin));
  }
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error === null) {
    await offerPasskey(data.session.access_token);
    return NextResponse.redirect(new URL(next, origin));
  }
  const reason = isAuthPKCECodeVerifierMissingError(error) ? 'here' : 'spent';
  return NextResponse.redirect(new URL(`/sign-in?error=${linkErrorCode(reason)}`, origin));
}
