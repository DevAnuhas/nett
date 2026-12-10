/**
 * The committed seal key (apple-seal-public.ts, written by scripts/auth/apple-seal-keygen.ts): a
 * P-256 public key with a usable key id, and never a private part. Anything else would either fail
 * every sign-in that keeps a token or put a private key in a public repository.
 */
import { describe, expect, it } from 'vitest';
import { isSealKid, seal } from '../../../src/auth/apple-seal.ts';
import { APPLE_SEAL_PUBLIC_KEY } from '../../../src/auth/apple-seal-public.ts';

describe('the committed seal public key', () => {
  it('is a P-256 public JWK and nothing more', () => {
    expect(Object.keys(APPLE_SEAL_PUBLIC_KEY.jwk).toSorted()).toStrictEqual(['crv', 'kty', 'x', 'y']);
    expect(APPLE_SEAL_PUBLIC_KEY.jwk).toMatchObject({ kty: 'EC', crv: 'P-256' });
  });

  it('has a key id that can sit in an envelope', () => {
    expect(isSealKid(APPLE_SEAL_PUBLIC_KEY.kid)).toBe(true);
  });

  it('seals', async () => {
    const envelope = await seal(
      'synthetic-token',
      { ownerId: '6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5e6f', clientId: 'com.nettsavings.app' },
      APPLE_SEAL_PUBLIC_KEY.jwk,
      APPLE_SEAL_PUBLIC_KEY.kid,
    );
    expect(envelope.startsWith(`v1.${APPLE_SEAL_PUBLIC_KEY.kid}.`)).toBe(true);
  });
});
