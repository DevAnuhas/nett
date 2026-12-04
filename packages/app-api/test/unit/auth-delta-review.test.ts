/**
 * Review-20: no token shape reaches the outage answer. The key set is jose's real remote one,
 * serving Supabase's rotating pair (current + standby, both ES256 on P-256) through `customFetch`,
 * so every token goes through the same getter, reload-on-unknown-kid included, as production.
 */
import { SignJWT, createRemoteJWKSet, customFetch, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES, authenticateApp } from '../../src/auth.ts';
import type { AppAuthConfig } from '../../src/auth.ts';
import { ISSUER } from './jwt-kit.ts';

const USER = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';

function b64url(value: unknown): string {
  return btoa(typeof value === 'string' ? value : JSON.stringify(value))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/[=]+$/u, '');
}

async function rotatingRemote(): Promise<{ auth: AppAuthConfig; sign: (header: object) => Promise<string> }> {
  const current = await generateKeyPair('ES256', { extractable: true });
  const standby = await generateKeyPair('ES256', { extractable: true });
  const keys = [
    { ...(await exportJWK(current.publicKey)), kid: 'current', alg: 'ES256', use: 'sig' },
    { ...(await exportJWK(standby.publicKey)), kid: 'standby', alg: 'ES256', use: 'sig' },
  ];
  const jwks = createRemoteJWKSet(new URL('https://project.supabase.test/auth/v1/.well-known/jwks.json'), {
    cooldownDuration: 0,
    [customFetch]: async () => Response.json({ keys }),
  });
  const attacker = await generateKeyPair('ES256');
  const sign = async (header: object) =>
    new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', ...header })
      .setSubject(USER)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(attacker.privateKey);
  return { auth: { issuer: ISSUER, audience: 'authenticated', jwks }, sign };
}

const BAD = { ok: false, kind: 'unauthorized', message: AUTH_MESSAGES.invalid };

describe('review-20: token shapes never read as an outage', () => {
  it.each([
    ['no kid', {}],
    ['an unknown kid', { kid: 'nobody' }],
    ['a numeric kid', { kid: 7 }],
    ['an array kid', { kid: ['current', 'standby'] }],
    ['a jku header', { kid: 'current', jku: 'https://attacker.test/jwks.json' }],
    ['an x5u header', { x5u: 'https://attacker.test/cert.pem' }],
    ['an embedded jwk', { jwk: { kty: 'EC', crv: 'P-256', x: 'AA', y: 'AA' } }],
  ])('a forged ES256 token with %s is a 401', async (_label, header) => {
    const { auth, sign } = await rotatingRemote();
    await expect(authenticateApp(`Bearer ${await sign(header)}`, auth)).resolves.toStrictEqual(BAD);
  });

  it.each([
    ['alg none', { alg: 'none' }],
    ['alg HS256', { alg: 'HS256', kid: 'current' }],
    ['alg ES384', { alg: 'ES384' }],
    ['alg RS256 with no RSA key published', { alg: 'RS256' }],
    ['alg PS256', { alg: 'PS256' }],
    ['alg __proto__', { alg: '__proto__' }],
    ['no alg', {}],
    ['a crit header', { alg: 'ES256', crit: ['exp'] }],
    ['b64 false', { alg: 'ES256', b64: false, crit: ['b64'] }],
  ])('a hand-built token with %s is a 401', async (_label, header) => {
    const { auth } = await rotatingRemote();
    const token = `${b64url(header)}.${b64url({ sub: USER, role: 'authenticated', exp: 4_102_444_800 })}.${b64url('sig')}`;
    await expect(authenticateApp(`Bearer ${token}`, auth)).resolves.toStrictEqual(BAD);
  });

  it.each([
    ['a header that is JSON null', 'null'],
    ['a header that is a JSON string', '"ES256"'],
    ['a header that is a JSON array', '[1,2]'],
    ['a header that is not JSON', '{alg:'],
  ])('a token with %s is a 401', async (_label, raw) => {
    const { auth } = await rotatingRemote();
    const token = `${b64url(raw)}.${b64url({ sub: USER })}.${b64url('sig')}`;
    await expect(authenticateApp(`Bearer ${token}`, auth)).resolves.toStrictEqual(BAD);
  });

  it('an oversized or junk bearer is a 401 before any key is read', async () => {
    let reads = 0;
    const auth: AppAuthConfig = {
      issuer: ISSUER,
      audience: 'authenticated',
      jwks: async () => {
        reads += 1;
        throw new TypeError('fetch failed');
      },
    };
    const results = await Promise.all(
      [`a.${'b'.repeat(20_000)}.c`, 'junk', 'a.b', 'a..c', 'a.b.c.d', '....'].map(async (t) =>
        authenticateApp(`Bearer ${t}`, auth),
      ),
    );
    const refused = { ok: false, kind: 'unauthorized', message: AUTH_MESSAGES.invalid };
    expect({ results, reads }).toStrictEqual({ results: Array.from({ length: 6 }, () => refused), reads: 0 });
  });
});
