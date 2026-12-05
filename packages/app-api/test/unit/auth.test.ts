/**
 * App bearer authentication (docs/ios/ARCHITECTURE.md §4.1): which Supabase access tokens are the
 * app's, and that every other kind is refused with a 401-shaped result.
 */
import { SignJWT, createRemoteJWKSet, customFetch, errors as joseErrors, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { APP_ACTOR_LABEL, AUTH_MESSAGES, appSignIn, authenticateApp } from '../../src/auth.ts';
import type { AppAuthConfig, AppAuthResult } from '../../src/auth.ts';
import { ISSUER, jwtKit } from './jwt-kit.ts';

/** An outage's cause, as the function logs it; anything else is shown whole, so a test names what it got. */
function outageCause(result: AppAuthResult): string {
  return result.ok || result.kind !== 'unavailable'
    ? `not an outage: ${JSON.stringify(result)}`
    : `${result.cause.name}: ${result.cause.message}`;
}

const USER = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';

function bearer(token: string): string {
  return `Bearer ${token}`;
}

describe('authenticateApp', () => {
  it('accepts a signed-in user session: the app actor, and the session the liveness check asks about', async () => {
    const kit = await jwtKit();
    const result = await authenticateApp(
      bearer(await kit.token(USER, { session_id: 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b' })),
      kit.auth,
    );
    expect(result).toStrictEqual({
      ok: true,
      actor: {
        type: 'web',
        userId: USER,
        id: 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b',
        label: APP_ACTOR_LABEL,
      },
      userId: USER,
      sessionId: 'f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b',
    });
  });

  it('lower-cases the user id, for the actor and the session check alike, and tolerates a missing session id', async () => {
    const kit = await jwtKit();
    const result = await authenticateApp(
      bearer(await kit.token(USER.toUpperCase(), { session_id: undefined })),
      kit.auth,
    );
    expect(result).toStrictEqual({
      ok: true,
      actor: { type: 'web', userId: USER, id: undefined, label: APP_ACTOR_LABEL },
      userId: USER,
      sessionId: undefined,
    });
  });

  it('accepts the scheme in any case', async () => {
    const kit = await jwtKit();
    const result = await authenticateApp(`bearer ${await kit.token(USER)}`, kit.auth);
    expect(result.ok).toBe(true);
  });

  it.each([
    ['no header', null],
    ['an empty header', ''],
    ['another scheme', 'Basic dXNlcjpwYXNz'],
    ['a bare token without a scheme', 'eyJ.eyJ.sig'],
    ['Bearer with nothing after it', 'Bearer '],
  ])('refuses %s as a missing sign-in', async (_label, header) => {
    const kit = await jwtKit();
    await expect(authenticateApp(header, kit.auth)).resolves.toStrictEqual({
      ok: false,
      kind: 'unauthorized',
      message: AUTH_MESSAGES.missing,
    });
  });

  it.each([
    ['not a JWT', 'Bearer nett_pat_abcdefghijklmnopqrstuvwxyz0123456789ABCD'],
    ['a device token', 'Bearer nett_dev_abcdefghijklmnopqrstuvwxyz012345'],
    ['a JWT with a broken signature', 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl'],
    ['an absurdly long token', `Bearer ${'a'.repeat(9000)}.b.c`],
  ])('refuses %s as an invalid session', async (_label, header) => {
    const kit = await jwtKit();
    await expect(authenticateApp(header, kit.auth)).resolves.toStrictEqual({
      ok: false,
      kind: 'unauthorized',
      message: AUTH_MESSAGES.invalid,
    });
  });

  it('refuses an expired token, a wrong issuer and a wrong audience', async () => {
    const kit = await jwtKit();
    const tokens = await Promise.all([
      kit.token(USER, {}, { expiresIn: Math.floor(Date.now() / 1000) - 60 }),
      kit.token(USER, {}, { issuer: 'https://other.supabase.test/auth/v1' }),
      kit.token(USER, {}, { audience: 'anon' }),
    ]);
    const results = await Promise.all(tokens.map(async (t) => authenticateApp(bearer(t), kit.auth)));
    expect(results.map((r) => r.ok)).toStrictEqual([false, false, false]);
  });

  it('refuses a token signed by a key the project does not publish', async () => {
    const kit = await jwtKit();
    const { privateKey } = await generateKeyPair('ES256');
    const result = await authenticateApp(bearer(await kit.token(USER, {}, { key: privateKey })), kit.auth);
    expect(result).toStrictEqual({ ok: false, kind: 'unauthorized', message: AUTH_MESSAGES.invalid });
  });

  it('refuses a shared-secret (HS256) token whatever its claims say', async () => {
    const kit = await jwtKit();
    const secret = new TextEncoder().encode('a-shared-secret-of-at-least-thirty-two-bytes!');
    const token = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .setSubject(USER)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(secret);
    const result = await authenticateApp(bearer(token), kit.auth);
    expect(result.ok).toBe(false);
  });

  it('refuses a token without exp or without sub', async () => {
    const kit = await jwtKit();
    const { privateKey } = await generateKeyPair('ES256');
    const noExp = await new SignJWT({ role: 'authenticated', sub: USER })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .sign(privateKey);
    const noSub = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(privateKey);
    const results = await Promise.all([noExp, noSub].map(async (t) => authenticateApp(bearer(t), kit.auth)));
    expect(results.map((r) => r.ok)).toStrictEqual([false, false]);
  });

  it.each([
    ['an MCP OAuth client token (client_id)', { client_id: 'some-client' }],
    ['an empty client_id', { client_id: '' }],
    ['an anonymous session', { is_anonymous: true }],
    ['the anon role', { role: 'anon' }],
    ['the service role', { role: 'service_role' }],
    ['no role at all', { role: undefined }],
  ])('refuses %s as not an app sign-in', async (_label, claims) => {
    const kit = await jwtKit();
    const result = await authenticateApp(bearer(await kit.token(USER, claims)), kit.auth);
    expect(result).toStrictEqual({ ok: false, kind: 'unauthorized', message: AUTH_MESSAGES.notApp });
  });

  it('accepts is_anonymous: false', async () => {
    const kit = await jwtKit();
    const result = await authenticateApp(bearer(await kit.token(USER, { is_anonymous: false })), kit.auth);
    expect(result.ok).toBe(true);
  });

  it('refuses a sub that is not a UUID', async () => {
    const kit = await jwtKit();
    const result = await authenticateApp(bearer(await kit.token('not-a-uuid')), kit.auth);
    expect(result).toStrictEqual({ ok: false, kind: 'unauthorized', message: AUTH_MESSAGES.invalid });
  });

  it('reports an unreachable key set as unavailable, never as a bad token', async () => {
    const kit = await jwtKit();
    const token = bearer(await kit.token(USER));
    const timeout: AppAuthConfig = {
      ...kit.auth,
      jwks: async () => {
        throw new joseErrors.JWKSTimeout();
      },
    };
    const network: AppAuthConfig = {
      ...kit.auth,
      jwks: async () => {
        throw new TypeError('fetch failed');
      },
    };
    // The cause travels with the outage, for the function's log line.
    expect([
      outageCause(await authenticateApp(token, timeout)),
      outageCause(await authenticateApp(token, network)),
    ]).toStrictEqual([
      'KeySetUnavailableError: the key set could not be read (ERR_JWKS_TIMEOUT: request timed out)',
      'KeySetUnavailableError: the key set could not be read (TypeError: fetch failed)',
    ]);
  });

  it('rethrows a failure that is neither the key set nor the token (a 500, never a sign-out)', async () => {
    const kit = await jwtKit();
    const broken: AppAuthConfig = {
      ...kit.auth,
      jwks: async () => {
        throw new RangeError('a library bug');
      },
    };
    await expect(authenticateApp(bearer(await kit.token(USER)), broken)).rejects.toThrow(RangeError);
  });

  it('reports a key set that answers an error or junk as unavailable, never as a bad token', async () => {
    const kit = await jwtKit();
    const token = bearer(await kit.token(USER));
    const answering = (response: () => Response): AppAuthConfig => ({
      ...kit.auth,
      jwks: createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`), {
        [customFetch]: async () => response(),
      }),
    });
    expect(
      outageCause(
        await authenticateApp(
          token,
          answering(() => new Response('down', { status: 503 })),
        ),
      ),
    ).toMatch(/^KeySetUnavailableError: the key set could not be read \(ERR_JOSE_GENERIC: /u);
    expect(
      outageCause(
        await authenticateApp(
          token,
          answering(() => new Response('slow down', { status: 429 })),
        ),
      ),
    ).toMatch(/^KeySetUnavailableError: the key set could not be read \(ERR_JOSE_GENERIC: /u);
    expect(
      outageCause(
        await authenticateApp(
          token,
          answering(() => new Response('<html>', { status: 200 })),
        ),
      ),
    ).toMatch(/^KeySetUnavailableError: the key set could not be read \(ERR_JOSE_GENERIC: /u);
  });
});

describe('appSignIn', () => {
  // Claims as jose hands them over: verified, so the audience is always `authenticated`.
  it('ignores an over-long session id, for the audit actor and the session check alike', () => {
    const claims = { sub: USER, aud: 'authenticated', role: 'authenticated', session_id: 'x'.repeat(101) };
    expect(appSignIn(claims)).toStrictEqual({
      actor: { type: 'web', userId: USER, id: undefined, label: APP_ACTOR_LABEL },
      userId: USER,
      sessionId: undefined,
    });
  });

  it("refuses claims that are not a person's own sign-in in words, with no session to check", () => {
    const base = { sub: USER, aud: 'authenticated', role: 'authenticated' };
    expect([
      appSignIn({ ...base, sub: 'not-a-uuid' }),
      appSignIn({ ...base, client_id: 'some-client' }),
    ]).toStrictEqual([AUTH_MESSAGES.invalid, AUTH_MESSAGES.notApp]);
  });
});
