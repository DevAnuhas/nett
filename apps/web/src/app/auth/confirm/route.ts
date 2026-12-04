/**
 * Retired (D-046, hardened): /auth/confirm?token_hash=… used to verify the one-time token on a
 * GET, then to name its account before a tap. A link's hash is sha224(email + 6-digit code), so a
 * page that answers differently for a live hash is an oracle for guessing links (review-6). It now
 * verifies nothing, looks nothing up and answers every request alike: to sign-in, keeping a safe
 * `next`. Real sign-in emails land on /auth/continue.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { safeNextPath, signInPath } from '@/lib/auth/paths';

export function GET(request: NextRequest): NextResponse {
  const { searchParams, origin } = request.nextUrl;
  return NextResponse.redirect(new URL(signInPath(safeNextPath(searchParams.get('next'))), origin));
}
