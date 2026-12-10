/**
 * ES256 JSON Web Tokens signed with Web Crypto (runtime-agnostic), the one signer for every Apple
 * JWT: Sign in with Apple's client secrets (apple.ts, scripts/auth/apple-client-secret.ts) and the
 * App Store Connect token (scripts/appstore/asc-token.ts). It imports nothing outside this
 * repository, so those scripts run with no install. The key is a `.p8` file's PKCS #8 PEM, as Apple
 * hands it out. Nothing here logs, and no error quotes a key.
 */
import { base64UrlEncode } from './base64url.ts';

const PEM = /-----BEGIN PRIVATE KEY-----(?<body>[\s\S]+?)-----END PRIVATE KEY-----/u;

/**
 * The DER bytes inside a PKCS #8 PEM, whitespace and CRs ignored. Throws RangeError for anything
 * else: no armour, an empty body, or a body that is not base64 (atob's own DOMException never
 * escapes, and no error quotes the text).
 */
export function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const notOne = new RangeError('es256: expected a PKCS #8 private key PEM');
  const body = PEM.exec(pem)?.groups?.body?.replaceAll(/\s+/gu, '');
  if (body === undefined || body === '' || !/^[A-Za-z0-9+/]+=*$/u.test(body)) throw notOne;
  try {
    return Uint8Array.from(atob(body), (char) => char.codePointAt(0) ?? 0);
  } catch {
    throw notOne;
  }
}

/**
 * A P-256 signing key from a `.p8` PEM. Rejects with RangeError for anything else: a text that is
 * not a PKCS #8 PEM (pemToPkcs8), or one whose key is not an ECDSA P-256 private key.
 */
export async function importEs256Key(pem: string): Promise<CryptoKey> {
  const der = pemToPkcs8(pem);
  try {
    return await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
    ]);
  } catch {
    throw new RangeError('es256: the key is not a P-256 private key');
  }
}

function encodedJson(value: unknown): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

/** A compact JWS: header and claims as given, signed ES256 (`alg` is the caller's to set). */
export async function es256Jwt(
  header: Readonly<Record<string, unknown>>,
  claims: Readonly<Record<string, unknown>>,
  key: CryptoKey,
): Promise<string> {
  const signingInput = `${encodedJson(header)}.${encodedJson(claims)}`;
  // Web Crypto's ECDSA signature is already r || s (IEEE P1363), which is what JWS ES256 wants.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}
