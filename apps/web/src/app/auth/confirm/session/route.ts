/** The /auth/confirm page posts an email link's token hash here (lib/auth/confirm-session.ts). */
import type { NextRequest, NextResponse } from 'next/server';
import { confirmWithTokenHash } from '@/lib/auth/confirm-session';
import { supabaseTokenHashSignIn } from '@/lib/supabase/link-session';

export async function POST(request: NextRequest): Promise<NextResponse> {
  return confirmWithTokenHash(request, supabaseTokenHashSignIn());
}
