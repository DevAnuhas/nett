/**
 * A local signing key and JWKS standing in for Supabase Auth (synthetic; no network). Shared by
 * the unit and DB tests: every caller builds its own key set (no module-level state).
 */
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type { JWTPayload } from 'jose';
import type { AppAuthConfig } from '../../src/auth.ts';

export const ISSUER = 'https://project.supabase.test/auth/v1';

export interface JwtKit {
  auth: AppAuthConfig;
  /** A Supabase-shaped access token for `sub` (role authenticated, 5 minutes) with extra claims. */
  token: (sub: string, claims?: JWTPayload, opts?: TokenOptions) => Promise<string>;
}

export interface TokenOptions {
  issuer?: string;
  audience?: string;
  expiresIn?: string | number;
  key?: CryptoKey;
  kid?: string;
}

export async function jwtKit(): Promise<JwtKit> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };
  const auth: AppAuthConfig = {
    issuer: ISSUER,
    audience: 'authenticated',
    jwks: createLocalJWKSet({ keys: [jwk] }),
  };
  const token = async (sub: string, claims: JWTPayload = {}, opts: TokenOptions = {}) =>
    new SignJWT({ role: 'authenticated', aal: 'aal1', session_id: crypto.randomUUID(), ...claims })
      .setProtectedHeader({ alg: 'ES256', kid: opts.kid ?? 'test-key' })
      .setSubject(sub)
      .setIssuer(opts.issuer ?? ISSUER)
      .setAudience(opts.audience ?? 'authenticated')
      .setIssuedAt()
      .setExpirationTime(opts.expiresIn ?? '5m')
      .sign(opts.key ?? privateKey);
  return { auth, token };
}
