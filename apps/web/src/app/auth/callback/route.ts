/**
 * PKCE email link landing (links sent before D-046's amendment may still sit in an inbox): exchanges
 * the code for a session where this browser holds the code verifier, offers a passkey, continues to
 * `next`. Elsewhere the verifier is missing: sign-in says so (lib/auth/callback.ts). New links land
 * on /auth/continue instead, which works in any browser.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { callbackDestination, exchangeOutcome } from '@/lib/auth/callback';
import { offerPasskey } from '@/lib/auth/passkey-offer-server';
import { safeNextPath } from '@/lib/auth/paths';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const next = safeNextPath(searchParams.get('next'));
  if (code === null || code === '') {
    return NextResponse.redirect(new URL(callbackDestination('no-code', next), origin));
  }
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  const outcome = exchangeOutcome(error);
  if (outcome === 'signed-in') await offerPasskey(data.session?.access_token);
  return NextResponse.redirect(new URL(callbackDestination(outcome, next), origin));
}
