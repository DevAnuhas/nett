/**
 * Web Share Target (manifest share_target): "Share > nett" on a statement file lands here as a
 * multipart POST. Imports it and shows the result, exactly like an upload.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { resultPath, runImport } from '@/lib/import/run-import';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const form = await request.formData();
  const file = form.get('statement');
  if (!(file instanceof File)) {
    return NextResponse.redirect(new URL('/import?error=no_file', request.url), 303);
  }
  const result = await runImport(file);
  const path = result.ok ? resultPath(result.data) : `/import?error=${result.error.code}`;
  return NextResponse.redirect(new URL(path, request.url), 303);
}
