/**
 * What an email-link POST needs (/auth/continue/session): only this site
 * may post (login CSRF), the body is a small plain form read with a cap before anything parses it,
 * the session's cookies are written onto the redirect itself, and no answer is ever cached.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import type { CookieOptions } from '@supabase/ssr';
import { passkeyOfferCookie } from './passkey-offer-server.ts';
import { safeNextPath, signInErrorPath } from './paths.ts';

/** Cookies as @supabase/ssr reads and writes them, bound to this request and its response. */
export interface SessionCookieJar {
  getAll: () => { name: string; value: string }[];
  setAll: (cookies: { name: string; value: string; options: CookieOptions }[]) => void;
}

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

/** Supabase Auth, or the database behind a check, could not be reached or failed: nothing was refused. */
export class AuthUnavailableError extends Error {
  override name = 'AuthUnavailableError';
}

/**
 * One call to Supabase Auth; a throw counts as a refusal. supabase-js throws, rather than returns
 * an error, on a token whose parts are not JSON, and its message quotes the decoded text: never
 * rethrown (a 500, logged with that text). An AuthUnavailableError goes on to handleLinkPost,
 * which says sign-in could not be reached.
 */
export async function refusedOnThrow<T>(call: () => Promise<T>, refused: T): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AuthUnavailableError) throw error;
    return refused;
  }
}

/** What a handler gets once the post is known to come from this site. */
export interface LinkPost {
  /** The posted form, or null when it was not a small plain form. */
  form: URLSearchParams | null;
  /** /sign-in?error=link-spent, keeping where the person was going. */
  spent: () => NextResponse;
  /**
   * Signs the browser in: `start` writes a session's cookies through the jar and returns its access
   * token (null: refused). Then the passkey offer for that session and a 303 to `next`. A session
   * that did not start may have written half its cookies: the spent redirect carries none.
   */
  signIn: (start: (jar: SessionCookieJar) => Promise<string | null>) => Promise<NextResponse>;
}

/**
 * Refuses a post from anywhere but this site (403), then hands the rest to `handle`. An
 * AuthUnavailableError from it becomes /sign-in?error=link-unavailable, keeping `next`.
 */
export async function handleLinkPost(
  request: NextRequest,
  handle: (post: LinkPost) => Promise<NextResponse>,
): Promise<NextResponse> {
  if (!fromThisSite(request)) return noStore(new NextResponse('Forbidden', { status: 403 }));
  const site = siteOrigin(request);
  const form = await readCappedForm(request);
  const next = safeNextPath(form?.get('next'));
  const failed = (error: 'link-spent' | 'link-unavailable'): NextResponse =>
    noStore(NextResponse.redirect(new URL(signInErrorPath(error, next), site), 303));
  const spent = (): NextResponse => failed('link-spent');
  const signIn = async (start: (jar: SessionCookieJar) => Promise<string | null>): Promise<NextResponse> => {
    const response = NextResponse.redirect(new URL(next, site), 303);
    const jar: SessionCookieJar = {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
      },
    };
    const accessToken = await refusedOnThrow(async () => start(jar), null);
    if (accessToken === null) return spent();
    const offer = passkeyOfferCookie(accessToken);
    if (offer !== null) response.cookies.set(offer.name, offer.value, offer.options);
    return noStore(response);
  };
  try {
    return await handle({ form, spent, signIn });
  } catch (error) {
    if (error instanceof AuthUnavailableError) return failed('link-unavailable');
    throw error;
  }
}
