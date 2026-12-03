/** The email link's landing page posts its access token here (lib/auth/continue-session.ts). */
import type { NextRequest, NextResponse } from 'next/server';
import { continueWithLink } from '@/lib/auth/continue-session';
import { supabaseLinkSignIn } from '@/lib/supabase/link-session';

export async function POST(request: NextRequest): Promise<NextResponse> {
  return continueWithLink(request, supabaseLinkSignIn(), new Date());
}
