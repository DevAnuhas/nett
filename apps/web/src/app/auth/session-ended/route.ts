/**
 * Where requireUser sends a browser it found signed out (lib/server/session.ts). The proxy trusts
 * the access token's signature alone, so a browser holding a token whose session has ended still
 * looks signed in to it and would be sent away from /sign-in, in a loop. This clears that
 * session's cookies (a local sign-out), then goes to /sign-in.
 *
 * A browser whose session is alive is left alone and sent home: a link to this page cannot sign
 * anyone out.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSessionUser } from '@/lib/server/session';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { origin } = request.nextUrl;
  if ((await getSessionUser()) !== null) return NextResponse.redirect(new URL('/', origin));
  const supabase = await createSupabaseServer();
  // Auth answers an ended session with 401/403/404, which supabase-js takes as signed out and
  // removes the cookies anyway.
  await supabase.auth.signOut({ scope: 'local' });
  return NextResponse.redirect(new URL('/sign-in', origin));
}
