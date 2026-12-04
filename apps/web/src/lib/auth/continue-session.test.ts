/**
 * POST /auth/continue/session (D-046 as amended): the landing page posts the email link's access
 * token; the handler checks the request came from this site, has Supabase Auth verify the token,
 * ends the link's session and signs the browser in with a fresh one, so the tokens the link left
 * in a URL, the browser's history or a scanner's log are dead after the tap. Supabase is a fake
 * here that writes cookies the way @supabase/ssr does (through the jar); J14 runs the real thing.
 */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { continueWithLink } from './continue-session.ts';
import type { LinkSignIn, LinkUser } from './continue-session.ts';
import { AuthUnavailableError } from './link-post.ts';
import { PASSKEY_OFFER_COOKIE } from './passkey-offer.ts';

const SITE = 'https://nett.example';

const NOW = new Date('2026-12-04T10:00:00.000Z');
const USER: LinkUser = { id: '7d0f3c2e-5b1a-4c8e-9f20-3a6b8c1d2e4f', email: 'someone@example.com' };

/** An access token as Supabase issues it; the handler reads its claims once Auth has verified it. */
function accessToken(sessionId: string, claims: Record<string, unknown> = {}): string {
  const payload = btoa(
    JSON.stringify({
      aud: 'authenticated',
      role: 'authenticated',
      session_id: sessionId,
      sub: USER.id,
      amr: [{ method: 'otp', timestamp: NOW.getTime() / 1000 - 20 }],
      ...claims,
    }),
  ).replaceAll('=', '');
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`;
}

/** An `amr` timestamp (seconds) this many minutes before NOW. */
function minutesAgo(minutes: number): number {
  return NOW.getTime() / 1000 - minutes * 60;
}

const LINK = accessToken('link-session');
const FRESH = accessToken('fresh-session');

type Step = 'userOf' | 'revoke' | 'isDemo' | 'startSession';

interface FakeOptions {
  /** The one access token Auth accepts. */
  good?: string;
  revokes?: boolean;
  demo?: boolean;
  starts?: boolean;
  /** A step that throws (as supabase-js does on a token whose parts are not JSON). */
  throwsAt?: Step;
  /** A step at which Auth cannot be reached. */
  unavailableAt?: Step;
}

/** Supabase Auth, recording each step in order. Starting a session writes its cookie first. */
function fakeSignIn(steps: Step[], options: FakeOptions = {}): LinkSignIn {
  const { good = LINK, revokes = true, demo = false, starts = true, throwsAt, unavailableAt } = options;
  const step = (name: Step): void => {
    steps.push(name);
    if (unavailableAt === name) throw new AuthUnavailableError();
    if (throwsAt === name) {
      throw new SyntaxError('JSON Parse error: Unexpected identifier "decoded-token-text"');
    }
  };
  return {
    userOf: async (token) => {
      step('userOf');
      return token === good ? USER : null;
    },
    revoke: async () => {
      step('revoke');
      return revokes;
    },
    isDemo: async () => {
      step('isDemo');
      return demo;
    },
    startSession: async (_user, jar) => {
      step('startSession');
      jar.setAll([{ name: 'sb-test-auth-token', value: 'fresh-session', options: { path: '/' } }]);
      return starts ? FRESH : null;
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

async function run(request: NextRequest, options: FakeOptions = {}) {
  const steps: Step[] = [];
  const response = await continueWithLink(request, fakeSignIn(steps, options), NOW);
  return {
    status: response.status,
    location: response.headers.get('location'),
    cookies: response.cookies.getAll().map((c) => c.name),
    steps,
  };
}

const SPENT = { status: 303, location: `${SITE}/sign-in?error=link-spent`, cookies: [] };

describe('continueWithLink', () => {
  it('verifies the link, ends its session, then signs in with a fresh one and continues to next', async () => {
    const result = await run(post({ access_token: LINK, next: '/timeline?t=1' }, FROM_SITE));
    expect(result).toStrictEqual({
      status: 303,
      location: `${SITE}/timeline?t=1`,
      cookies: ['sb-test-auth-token', PASSKEY_OFFER_COOKIE],
      steps: ['userOf', 'revoke', 'isDemo', 'startSession'],
    });
  });

  it('offers a passkey to the fresh session, never to the link one', async () => {
    const response = await continueWithLink(post({ access_token: LINK }, FROM_SITE), fakeSignIn([]), NOW);
    expect(response.cookies.get(PASSKEY_OFFER_COOKIE)?.value).toBe('fresh-session');
  });

  it('ignores a posted refresh token (pages opened before the change still post one)', async () => {
    const result = await run(post({ access_token: LINK, refresh_token: 'r' }, FROM_SITE));
    expect([result.status, result.location, result.steps.length]).toStrictEqual([303, `${SITE}/`, 4]);
  });

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['no origin at all', {}],
    ['an origin that is not a URL', { origin: 'null' }],
  ])('refuses a post from %s without asking Supabase', async (_label, headers) => {
    const result = await run(post({ access_token: LINK }, headers));
    expect(result).toStrictEqual({ status: 403, location: null, cookies: [], steps: [] });
  });

  it.each([
    ['no token', {}],
    ['only a refresh token', { refresh_token: 'r' }],
    ['a token too long to be real', { access_token: 'a'.repeat(9000) }],
  ])('sends %s to sign-in as a spent link, without asking Supabase', async (_label, fields) => {
    await expect(run(post(fields, FROM_SITE))).resolves.toStrictEqual({ ...SPENT, steps: [] });
  });

  it('sends a token Auth refuses to sign-in as spent, revoking and minting nothing', async () => {
    const result = await run(post({ access_token: accessToken('forged') }, FROM_SITE));
    expect(result).toStrictEqual({ ...SPENT, steps: ['userOf'] });
  });

  it('signs nobody in when the link session cannot be ended: it would stay usable', async () => {
    const result = await run(post({ access_token: LINK }, FROM_SITE), { revokes: false });
    expect(result).toStrictEqual({ ...SPENT, steps: ['userOf', 'revoke'] });
  });

  it('sends a fresh session that could not start to sign-in, dropping its half-written cookie', async () => {
    const result = await run(post({ access_token: LINK }, FROM_SITE), { starts: false });
    expect(result).toStrictEqual({ ...SPENT, steps: ['userOf', 'revoke', 'isDemo', 'startSession'] });
  });

  it.each(['userOf', 'revoke', 'isDemo', 'startSession'] as const)(
    'refuses, never rethrows, when %s throws (its message may quote token text)',
    async (throwsAt) => {
      const result = await run(post({ access_token: LINK }, FROM_SITE), { throwsAt });
      expect([result.status, result.location, result.cookies]).toStrictEqual([
        SPENT.status,
        SPENT.location,
        SPENT.cookies,
      ]);
    },
  );

  describe('login CSRF: a link carrying a session someone else chose', () => {
    it.each([
      ['a password sign-in', { amr: [{ method: 'password', timestamp: minutesAgo(1) }] }],
      ['a passkey sign-in', { amr: [{ method: 'passkey', timestamp: minutesAgo(1) }] }],
      ['an email link used over 15 minutes ago', { amr: [{ method: 'otp', timestamp: minutesAgo(16) }] }],
      ['a token for another user than Auth reports', { sub: '00000000-0000-4000-8000-000000000000' }],
    ])('refuses %s: ends that session, signs nobody in', async (_label, claims) => {
      const token = accessToken('attacker-session', claims);
      const result = await run(post({ access_token: token }, FROM_SITE), { good: token });
      expect(result).toStrictEqual({ ...SPENT, steps: ['userOf', 'revoke'] });
    });

    it('refuses an MCP client’s OAuth token, even one Auth answers for and lets end (D-111)', async () => {
      // Auth's /user answers for an OAuth client's token. Its amr is `oauth_provider/…` and Auth
      // refuses it at /logout, so today it never gets this far; the claims check alone must refuse it.
      const token = accessToken('agent-session', { client_id: '72e6417c-131a-42bc-9396-be0dba5672b7' });
      const result = await run(post({ access_token: token }, FROM_SITE), { good: token });
      expect(result).toStrictEqual({ ...SPENT, steps: ['userOf', 'revoke'] });
    });

    it('accepts an email link used 14 minutes ago', async () => {
      const token = accessToken('link-session', { amr: [{ method: 'otp', timestamp: minutesAgo(14) }] });
      const result = await run(post({ access_token: token }, FROM_SITE), { good: token });
      expect(result.steps).toStrictEqual(['userOf', 'revoke', 'isDemo', 'startSession']);
    });

    it('refuses the demo workspace: anyone can hold a fresh demo session', async () => {
      const result = await run(post({ access_token: LINK }, FROM_SITE), { demo: true });
      expect(result).toStrictEqual({ ...SPENT, steps: ['userOf', 'revoke', 'isDemo'] });
    });
  });

  it.each(['userOf', 'revoke', 'isDemo', 'startSession'] as const)(
    'says sign-in could not be reached when Auth is down at %s, keeping next, setting no cookie',
    async (unavailableAt) => {
      const result = await run(post({ access_token: LINK, next: '/plan' }, FROM_SITE), { unavailableAt });
      expect([result.status, result.location, result.cookies]).toStrictEqual([
        303,
        `${SITE}/sign-in?next=%2Fplan&error=link-unavailable`,
        [],
      ]);
    },
  );

  it.each(['//evil.example', 'https://evil.example/', String.raw`/\evil.example`, '/auth/continue'])(
    'never continues to an unsafe next (%s): home instead',
    async (next) => {
      const result = await run(post({ access_token: LINK, next }, FROM_SITE));
      expect([result.status, result.location]).toStrictEqual([303, `${SITE}/`]);
    },
  );

  it('keeps where the person was going when the link is spent', async () => {
    const result = await run(post({ next: '/timeline' }, FROM_SITE));
    expect(result.location).toBe(`${SITE}/sign-in?next=%2Ftimeline&error=link-spent`);
  });

  it('refuses a body over the size cap before reading any of it as a form', async () => {
    const result = await run(post({ access_token: LINK, padding: 'x'.repeat(20_000) }, FROM_SITE));
    expect(result).toStrictEqual({ ...SPENT, steps: [] });
  });

  it('refuses a streamed body (no length given) once it passes the cap', async () => {
    const chunk = new TextEncoder().encode(`access_token=${LINK}&padding=${'x'.repeat(8000)}`);
    const request = new NextRequest(`${SITE}/auth/continue/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE },
      body: repeatedStream(chunk, 3),
      duplex: 'half',
    });
    expect(request.headers.get('content-length')).toBeNull();
    await expect(run(request)).resolves.toStrictEqual({ ...SPENT, steps: [] });
  });

  it('refuses a body that is not a plain form post', async () => {
    const form = new FormData();
    form.set('access_token', LINK);
    const request = new NextRequest(`${SITE}/auth/continue/session`, {
      method: 'POST',
      headers: { origin: SITE },
      body: form,
    });
    await expect(run(request)).resolves.toStrictEqual({ ...SPENT, steps: [] });
  });

  it('answers no-store whether it signs in, refuses the origin or finds the link spent', async () => {
    const answers = await Promise.all([
      continueWithLink(post({ access_token: LINK }, FROM_SITE), fakeSignIn([]), NOW),
      continueWithLink(post({ access_token: LINK }, { origin: 'https://evil.example' }), fakeSignIn([]), NOW),
      continueWithLink(post({}, FROM_SITE), fakeSignIn([]), NOW),
      continueWithLink(post({ access_token: accessToken('forged') }, FROM_SITE), fakeSignIn([]), NOW),
    ]);
    expect(answers.map((r) => [r.status, r.headers.get('cache-control')])).toStrictEqual([
      [303, 'no-store'],
      [403, 'no-store'],
      [303, 'no-store'],
      [303, 'no-store'],
    ]);
  });

  it('accepts the forwarded host a proxy reports as the site', async () => {
    const request = new NextRequest('http://internal:3000/auth/continue/session', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: SITE,
        'x-forwarded-host': 'nett.example',
        'x-forwarded-proto': 'https',
      },
      body: new URLSearchParams({ access_token: LINK }),
    });
    const result = await run(request);
    expect([result.status, result.location]).toStrictEqual([303, `${SITE}/`]);
  });
});
