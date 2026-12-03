/**
 * What the email-link POSTs share (/auth/continue/session, /auth/confirm/session): only this site
 * may post (login CSRF), the body is a small plain form read with a cap before anything parses it,
 * and no answer is ever cached.
 */
import 'server-only';
import type { NextRequest, NextResponse } from 'next/server';

/** Far above a real post (one token of at most 8 KiB, `next`), far below anything that hurts. */
export const MAX_FORM_BYTES = 16 * 1024;

/** This site's origin as the browser sees it (a proxy reports it in the forwarded headers). */
export function siteOrigin(request: NextRequest): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
  const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(/:$/u, '');
  return `${proto}://${host}`;
}

/** The request's Origin is this site's. A missing, `null` or malformed Origin is not. */
export function fromThisSite(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  try {
    return new URL(origin).origin === new URL(siteOrigin(request)).origin;
  } catch {
    return false;
  }
}

function joined(chunks: readonly Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/**
 * The posted form, or null: not `application/x-www-form-urlencoded` (what the pages' forms send),
 * declared or found to be over `maxBytes`, or unreadable. Reading stops at the cap, so an endless
 * body costs at most `maxBytes` of memory.
 */
export async function readCappedForm(
  request: NextRequest,
  maxBytes = MAX_FORM_BYTES,
): Promise<URLSearchParams | null> {
  const type = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!type.startsWith('application/x-www-form-urlencoded')) return null;
  const declared = Number(request.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (request.body === null) return new URLSearchParams();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > maxBytes) return null;
      chunks.push(chunk);
    }
  } catch {
    return null;
  }
  return new URLSearchParams(new TextDecoder().decode(joined(chunks, size)));
}

export function noStore(response: NextResponse): NextResponse {
  response.headers.set('cache-control', 'no-store');
  return response;
}
