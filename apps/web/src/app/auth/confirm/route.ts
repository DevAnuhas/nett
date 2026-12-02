/**
 * Email link (token hash) landing: /auth/confirm?token_hash=…&type=magiclink&next=/
 * Verifies the one-time token server-side, sets the session cookie, continues to `next`.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { parseEmailOtpType, safeNextPath } from '@/lib/auth/paths';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams, origin } = request.nextUrl;
  const tokenHash = searchParams.get('token_hash');
  const type = parseEmailOtpType(searchParams.get('type'));
  const next = safeNextPath(searchParams.get('next'));
  if (tokenHash !== null && tokenHash !== '' && type !== null) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error === null) return NextResponse.redirect(new URL(next, origin));
  }
  return NextResponse.redirect(new URL('/sign-in?error=link', origin));
}
