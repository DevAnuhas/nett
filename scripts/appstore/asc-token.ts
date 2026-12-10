/**
 * App Store Connect API token (docs/appstore/README.md): an ES256 JWT signed with the team API
 * key's `.p8`, `aud` appstoreconnect-v1, at most 20 minutes. Web Crypto only, through the server's
 * one ES256 signer (packages/server/src/auth/es256-jwt.ts, which imports nothing outside this
 * repository), so the scripts run with no install (CI and the Mac alike). The key is read by the
 * caller; nothing here logs it, and errors never quote it.
 */
import { es256Jwt, importEs256Key, pemToPkcs8 } from '../../packages/server/src/auth/es256-jwt.ts';

/** Apple refuses tokens that live longer than 20 minutes. */
export const ASC_TOKEN_TTL_SECONDS = 19 * 60;

export interface AscKey {
  /** The 10-character key id App Store Connect shows next to the key. */
  keyId: string;
  /** The issuer id (a UUID) shown above the team keys. */
  issuerId: string;
  /** The `.p8` file's text, as downloaded. */
  privateKeyPem: string;
}

const KEY_ID = /^[A-Z0-9]{10}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The signing key, with App Store Connect's own words for each way a `.p8` can be wrong. */
async function signingKey(pem: string): Promise<CryptoKey> {
  try {
    pemToPkcs8(pem);
  } catch {
    throw new Error('App Store Connect key: expected the .p8 file as downloaded (a PKCS #8 private key)');
  }
  return importEs256Key(pem).catch(() => {
    throw new Error('App Store Connect key: the .p8 file is not a P-256 private key');
  });
}

export async function ascToken(input: AscKey & { now: Date }): Promise<string> {
  if (!KEY_ID.test(input.keyId)) throw new Error('App Store Connect key id must be 10 letters and digits');
  if (!UUID.test(input.issuerId)) throw new Error('App Store Connect issuer id must be a UUID');
  const key = await signingKey(input.privateKeyPem);
  const iat = Math.floor(input.now.getTime() / 1000);
  return es256Jwt(
    { alg: 'ES256', kid: input.keyId, typ: 'JWT' },
    { iss: input.issuerId, iat, exp: iat + ASC_TOKEN_TTL_SECONDS, aud: 'appstoreconnect-v1' },
    key,
  );
}
