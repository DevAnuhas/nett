/**
 * POST /auth/continue/session (D-046 as amended): the landing page posts the email link's two
 * tokens; the handler checks the request came from this site, has Supabase Auth verify them, and
 * sets the session cookies. Supabase is a fake here that writes cookies the way @supabase/ssr does
 * (through the jar); the e2e journey runs the real thing.
 */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { continueWithLink } from './continue-session.ts';
import type { LinkSessionAuth, SessionCookieJar } from './continue-session.ts';
import { PASSKEY_OFFER_COOKIE } from './passkey-offer.ts';

const SITE = 'https://nett.example';

/** An access token as Supabase issues it (only the session id is read, unverified). */
function accessToken(sessionId: string): string {
  const payload = btoa(JSON.stringify({ session_id: sessionId })).replaceAll('=', '');
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`;
}

interface Calls {
  tokens: { accessToken: string; refreshToken: string }[];
}

/** Accepts exactly `good` (writing the session cookie through the jar), refuses anything else. */
function fakeAuth(good: string, calls: Calls): (jar: SessionCookieJar) => LinkSessionAuth {
  return (jar) => ({
    setSession: async (tokens) => {
      calls.tokens.push(tokens);
      if (tokens.accessToken !== good) return null;
      jar.setAll([
        { name: 'sb-test-auth-token', value: 'base64-session', options: { path: '/', httpOnly: true } },
      ]);
      return tokens.accessToken;
    },
  });
}

/**
 * Throws the way supabase-js does on a JWT whose parts are not JSON (rather than returning an
 * error), after half-writing a cookie. The message quotes the decoded text, so it must go nowhere.
 */
function throwingAuth(jar: SessionCookieJar): LinkSessionAuth {
  return {
    setSession: async () => {
      jar.setAll([{ name: 'sb-test-auth-token', value: 'half-written', options: { path: '/' } }]);
      throw new SyntaxError('JSON Parse error: Unexpected identifier "decoded-token-text"');
    },
  };
}

/** A body streamed in `times` equal chunks, with no length announced (as a chunked upload). */
function repeatedStream(chunk: Uint8Array, times: number): ReadableStream<Uint8Array> {
  const chunks = Array.from({ length: times }, () => chunk);
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift();
      if (next === undefined) controller.close();
      else controller.enqueue(next);
    },
  });
}

const FROM_SITE = { origin: SITE };

function post(fields: Record<string, string>, headers: Record<string, string>): NextRequest {
  return new NextRequest(`${SITE}/auth/continue/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields),
  });
}

async function run(request: NextRequest, good = accessToken('s-1')) {
  const calls: Calls = { tokens: [] };
  const response = await continueWithLink(request, fakeAuth(good, calls));
  return {
    status: response.status,
    location: response.headers.get('location'),
    cookies: response.cookies.getAll().map((c) => c.name),
    verified: calls.tokens.length,
  };
}

const SIGNED_OUT = { location: `${SITE}/sign-in?error=link-spent`, cookies: [], verified: 0 };

describe('continueWithLink', () => {
  it('sets the session and the passkey offer on a valid link, then continues to next', async () => {
    const token = accessToken('s-1');
    const result = await run(
      post({ access_token: token, refresh_token: 'r', next: '/timeline?t=1' }, FROM_SITE),
      token,
    );
    expect(result).toStrictEqual({
      status: 303,
      location: `${SITE}/timeline?t=1`,
      cookies: ['sb-test-auth-token', PASSKEY_OFFER_COOKIE],
      verified: 1,
    });
  });

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['no origin at all', {}],
    ['an origin that is not a URL', { origin: 'null' }],
  ])('refuses a post from %s without asking Supabase', async (_label, headers) => {
    const result = await run(post({ access_token: accessToken('s-1'), refresh_token: 'r' }, headers));
    expect(result).toStrictEqual({ status: 403, location: null, cookies: [], verified: 0 });
  });

  it.each([
    ['no tokens', {}],
    ['only the access token', { access_token: accessToken('s-1') }],
    ['only the refresh token', { refresh_token: 'r' }],
    ['a token too long to be real', { access_token: 'a'.repeat(9000), refresh_token: 'r' }],
  ])('sends %s to sign-in as a spent link, without asking Supabase', async (_label, fields) => {
    const result = await run(post(fields, FROM_SITE));
    expect(result).toStrictEqual({ status: 303, ...SIGNED_OUT });
  });

  it('sends tokens Supabase refuses to sign-in as a spent link, setting no cookie', async () => {
    const result = await run(post({ access_token: accessToken('forged'), refresh_token: 'r' }, FROM_SITE));
    expect(result).toStrictEqual({ status: 303, ...SIGNED_OUT, verified: 1 });
  });

  it('sends tokens Supabase throws on to sign-in as a spent link, never a server error', async () => {
    const response = await continueWithLink(
      post({ access_token: accessToken('s-1'), refresh_token: 'r' }, FROM_SITE),
      throwingAuth,
    );
    expect({
      status: response.status,
      location: response.headers.get('location'),
      cookies: response.cookies.getAll().map((c) => c.name),
    }).toStrictEqual({ status: 303, location: SIGNED_OUT.location, cookies: [] });
  });

  it.each(['//evil.example', 'https://evil.example/', String.raw`/\evil.example`, '/auth/continue'])(
    'never continues to an unsafe next (%s): home instead',
    async (next) => {
      const token = accessToken('s-1');
      const result = await run(post({ access_token: token, refresh_token: 'r', next }, FROM_SITE), token);
      expect([result.status, result.location]).toStrictEqual([303, `${SITE}/`]);
    },
  );

  it('keeps where the person was going when the link is spent', async () => {
    const result = await run(post({ next: '/timeline' }, FROM_SITE));
    expect(result.location).toBe(`${SITE}/sign-in?next=%2Ftimeline&error=link-spent`);
  });

  it('refuses a body over the size cap before reading any of it as a form', async () => {
    const token = accessToken('s-1');
    const result = await run(
      post({ access_token: token, refresh_token: 'r', padding: 'x'.repeat(20_000) }, FROM_SITE),
      token,
    );
    expect(result).toStrictEqual({ status: 303, ...SIGNED_OUT });
  });

  it('refuses a streamed body (no length given) once it passes the cap', async () => {
    const token = accessToken('s-1');
    const chunk = new TextEncoder().encode(
      `access_token=${token}&refresh_token=r&padding=${'x'.repeat(8000)}`,
    );
    const body = repeatedStream(chunk, 3);
    const request = new NextRequest(`${SITE}/auth/continue/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE },
      body,
      duplex: 'half',
    });
    expect(request.headers.get('content-length')).toBeNull();
    await expect(run(request, token)).resolves.toStrictEqual({ status: 303, ...SIGNED_OUT });
  });

  it('refuses a body that is not a plain form post', async () => {
    const token = accessToken('s-1');
    const form = new FormData();
    form.set('access_token', token);
    form.set('refresh_token', 'r');
    const request = new NextRequest(`${SITE}/auth/continue/session`, {
      method: 'POST',
      headers: { origin: SITE },
      body: form,
    });
    await expect(run(request, token)).resolves.toStrictEqual({ status: 303, ...SIGNED_OUT });
  });

  it('answers no-store whether it signs in, refuses the origin or finds the link spent', async () => {
    const token = accessToken('s-1');
    const auth = fakeAuth(token, { tokens: [] });
    const answers = await Promise.all([
      continueWithLink(post({ access_token: token, refresh_token: 'r' }, FROM_SITE), auth),
      continueWithLink(
        post({ access_token: token, refresh_token: 'r' }, { origin: 'https://evil.example' }),
        auth,
      ),
      continueWithLink(post({}, FROM_SITE), auth),
      continueWithLink(post({ access_token: accessToken('forged'), refresh_token: 'r' }, FROM_SITE), auth),
    ]);
    expect(answers.map((r) => [r.status, r.headers.get('cache-control')])).toStrictEqual([
      [303, 'no-store'],
      [403, 'no-store'],
      [303, 'no-store'],
      [303, 'no-store'],
    ]);
  });

  it('accepts the forwarded host a proxy reports as the site', async () => {
    const token = accessToken('s-1');
    const request = new NextRequest('http://internal:3000/auth/continue/session', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: SITE,
        'x-forwarded-host': 'nett.example',
        'x-forwarded-proto': 'https',
      },
      body: new URLSearchParams({ access_token: token, refresh_token: 'r' }),
    });
    const result = await run(request, token);
    expect([result.status, result.location]).toStrictEqual([303, `${SITE}/`]);
  });
});
