/**
 * Where requireUser sends a browser it found signed out (lib/server/session.ts). The proxy trusts
 * the access token's signature alone, so a browser holding a token whose session has ended still
 * looks signed in to it and would be sent away from /sign-in, in a loop. This clears that
 * session's cookies (a local sign-out), then goes to /sign-in.
 *
 * Only a session known to have ended is signed out (sessionEndedStep). A live one is left alone and
 * sent home, so a link to this page cannot sign anyone out; so is one nobody could check (Auth or
 * the database not answering), so an outage never ends a live session.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSessionCheck, sessionEndedStep } from '@/lib/server/session';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { origin } = request.nextUrl;
  if (sessionEndedStep(await getSessionCheck()) === 'home') {
    return NextResponse.redirect(new URL('/', origin));
  }
  const supabase = await createSupabaseServer();
  // Auth answers an ended session with 401/403/404, which supabase-js takes as signed out and
  // removes the cookies anyway.
  await supabase.auth.signOut({ scope: 'local' });
  return NextResponse.redirect(new URL('/sign-in', origin));
}
