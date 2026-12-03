/**
 * Email link (PKCE) landing: exchanges the code for a session, offers a passkey to that session
 * (the app shell's card), then continues to `next`.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { offerPasskey } from '@/lib/auth/passkey-offer-server';
import { safeNextPath } from '@/lib/auth/paths';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const next = safeNextPath(searchParams.get('next'));
  if (code !== null && code !== '') {
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error === null) {
      await offerPasskey(data.session.access_token);
      return NextResponse.redirect(new URL(next, origin));
    }
  }
  return NextResponse.redirect(new URL('/sign-in?error=link', origin));
}
