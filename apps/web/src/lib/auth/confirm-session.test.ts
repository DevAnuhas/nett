/**
 * POST /auth/confirm/session: the /auth/confirm page posts an email link's token hash when the
 * person taps "Continue as …"; only then is the one-time token verified (used up). Supabase is a
 * fake here that writes cookies the way @supabase/ssr does (through the jar); journeys sign in
 * through the real thing (e2e/support/session.ts).
 */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { confirmWithTokenHash } from './confirm-session.ts';
import type { TokenHashSignIn } from './confirm-session.ts';
import { PASSKEY_OFFER_COOKIE } from './passkey-offer.ts';

const SITE = 'https://nett.example';
const HASH = 'a1'.repeat(28);

function session(sessionId: string): string {
  return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ session_id: sessionId })).replaceAll('=', '')}.sig`;
}

/** Verifies exactly HASH (writing the session cookie), refuses anything else; records what it saw. */
function fakeAuth(seen: string[], options: { throws?: boolean } = {}): TokenHashSignIn {
  return {
    verify: async (tokenHash, type, jar) => {
      seen.push(`${type}:${tokenHash}`);
      jar.setAll([{ name: 'sb-test-auth-token', value: 'session', options: { path: '/' } }]);
      if (options.throws === true) throw new SyntaxError('quoted "token text"');
      return tokenHash === HASH ? session('confirmed') : null;
    },
  };
}

function post(fields: Record<string, string>, origin: string | null = SITE): NextRequest {
  return new NextRequest(`${SITE}/auth/confirm/session`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(origin === null ? {} : { origin }),
    },
    body: new URLSearchParams(fields),
  });
}

async function run(request: NextRequest, options: { throws?: boolean } = {}) {
  const seen: string[] = [];
  const response = await confirmWithTokenHash(request, fakeAuth(seen, options));
  return {
    status: response.status,
    location: response.headers.get('location'),
    cookies: response.cookies.getAll().map((c) => c.name),
    cache: response.headers.get('cache-control'),
    seen,
  };
}

describe('confirmWithTokenHash', () => {
  it('verifies the token at the tap, sets the session and the passkey offer, continues to next', async () => {
    await expect(
      run(post({ token_hash: HASH, type: 'magiclink', next: '/timeline' })),
    ).resolves.toStrictEqual({
      status: 303,
      location: `${SITE}/timeline`,
      cookies: ['sb-test-auth-token', PASSKEY_OFFER_COOKIE],
      cache: 'no-store',
      seen: [`magiclink:${HASH}`],
    });
  });

  it.each([
    ['another site', 'https://evil.example'],
    ['no origin', null],
  ])('refuses a post from %s without verifying anything', async (_label, origin) => {
    const result = await run(post({ token_hash: HASH, type: 'magiclink' }, origin));
    expect([result.status, result.cookies, result.seen]).toStrictEqual([403, [], []]);
  });

  it.each([
    ['no token hash', { type: 'magiclink' }],
    ['a hash of the wrong shape', { token_hash: 'abc', type: 'magiclink' }],
    ['an empty hash', { token_hash: '', type: 'magiclink' }],
    ['no type', { token_hash: HASH }],
    ['a type that is not an email link', { token_hash: HASH, type: 'sms' }],
  ])('sends %s to sign-in as spent, keeping next, without verifying', async (_label, fields) => {
    const result = await run(post({ ...fields, next: '/plan' }));
    expect(result).toStrictEqual({
      status: 303,
      location: `${SITE}/sign-in?next=%2Fplan&error=link-spent`,
      cookies: [],
      cache: 'no-store',
      seen: [],
    });
  });

  it('sends a token Auth refuses (used, expired) to sign-in as spent, dropping its cookie', async () => {
    const result = await run(post({ token_hash: 'b2'.repeat(28), type: 'magiclink' }));
    expect([result.location, result.cookies]).toStrictEqual([`${SITE}/sign-in?error=link-spent`, []]);
  });

  it('refuses, never rethrows, when verifying throws', async () => {
    const result = await run(post({ token_hash: HASH, type: 'magiclink' }), { throws: true });
    expect([result.status, result.location, result.cookies]).toStrictEqual([
      303,
      `${SITE}/sign-in?error=link-spent`,
      [],
    ]);
  });

  it('never continues to an unsafe next', async () => {
    const result = await run(post({ token_hash: HASH, type: 'magiclink', next: '//evil.example' }));
    expect(result.location).toBe(`${SITE}/`);
  });
});
