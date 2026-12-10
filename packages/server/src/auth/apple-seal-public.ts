/**
 * The public half of the key that seals Sign in with Apple refresh tokens (docs/sign-in-providers.md
 * §4.2, D-186). Public by nature: anyone may seal with it; only the Supabase functions can open
 * (APPLE_TOKEN_SEAL_PRIVATE). Written by scripts/auth/apple-seal-keygen.ts: a rotation replaces it with a new
 * key id, and the functions keep the old private key until no stored token needs it.
 */
import type { SealPublicKey } from './apple-seal.ts';

export const APPLE_SEAL_PUBLIC_KEY: SealPublicKey = {
  kid: '20261210-1ed0222b',
  jwk: {
    kty: 'EC',
    crv: 'P-256',
    x: 'n92OsBy_lqtPJWl2qnWnieBi024cGYNzQPqkMmFNfhY',
    y: 'YXOC9CNd2qJSgW4GvLp8IGYcwoQ-YTW7jrzwgsQLYNE',
  },
};
