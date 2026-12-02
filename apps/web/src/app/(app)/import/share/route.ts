/**
 * Web Share Target (manifest share_target): "Share > nett" on a statement file lands here as a
 * multipart POST. Imports it and shows the result, exactly like an upload. A multipart form is a
 * "simple" request any site can send, so cross-site posts are refused before the body is read
 * (like push/subscribe), on top of SameSite session cookies.
 */
import { isCrossSiteRequest } from '@nett/server/platform/http.ts';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { appOrigin } from '@/env';
import { resultPath, runImport } from '@/lib/import/run-import';

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (isCrossSiteRequest(request, appOrigin())) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const form = await request.formData();
  const file = form.get('statement');
  if (!(file instanceof File)) {
    return NextResponse.redirect(new URL('/import?error=no_file', request.url), 303);
  }
  const result = await runImport(file);
  const path = result.ok ? resultPath(result.data) : `/import?error=${result.error.code}`;
  return NextResponse.redirect(new URL(path, request.url), 303);
}
