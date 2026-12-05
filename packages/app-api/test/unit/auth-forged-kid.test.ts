/**
 * What the app API counts as a key-set outage. Only a key set that cannot be read is an outage
 * (D-059); a token's own problems stay a 401, as MCP keeps them `invalid_token`.
 *
 * Supabase publishes its standby key next to the current one, both ES256 on P-256, so a forged
 * token that leaves out `kid` matches both and jose throws JWKSMultipleMatchingKeys. That is the
 * token's problem: a 401, never a 500 that would look like an Auth outage.
 */
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { AUTH_MESSAGES, authenticateApp } from '../../src/auth.ts';
import type { AppAuthConfig } from '../../src/auth.ts';
import { ISSUER } from './jwt-kit.ts';

const USER = '0b9f2c1e-4d5a-4f6b-8c7d-9e0f1a2b3c4d';

/** A key set like Supabase's during a rotation: the current key and the standby key, both ES256. */
async function rotatingKeySet(): Promise<AppAuthConfig> {
  const current = await generateKeyPair('ES256', { extractable: true });
  const standby = await generateKeyPair('ES256', { extractable: true });
  const keys = [
    { ...(await exportJWK(current.publicKey)), kid: 'current', alg: 'ES256', use: 'sig' },
    { ...(await exportJWK(standby.publicKey)), kid: 'standby', alg: 'ES256', use: 'sig' },
  ];
  return { issuer: ISSUER, audience: 'authenticated', jwks: createLocalJWKSet({ keys }) };
}

/** A token signed with a key Nett never published, and no `kid` in its header. */
async function forgedWithoutKid(): Promise<string> {
  const attacker = await generateKeyPair('ES256');
  return new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'ES256' })
    .setSubject(USER)
    .setIssuer(ISSUER)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(attacker.privateKey);
}

describe('key-set outage classification', () => {
  it('answers a forged token without kid as a bad token, not as an outage', async () => {
    const auth = await rotatingKeySet();
    const result = await authenticateApp(`Bearer ${await forgedWithoutKid()}`, auth);
    expect(result).toStrictEqual({ ok: false, kind: 'unauthorized', message: AUTH_MESSAGES.invalid });
  });
});
