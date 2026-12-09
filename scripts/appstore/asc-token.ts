/**
 * App Store Connect API token (docs/appstore/README.md): an ES256 JWT signed with the team API
 * key's `.p8`, `aud` appstoreconnect-v1, at most 20 minutes. Web Crypto only, so the scripts run
 * with no install (CI and the Mac alike). The key is read by the caller; nothing here logs it, and
 * errors never quote it.
 */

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

function base64Url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCodePoint(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/[=]+$/u, '');
}

function encodeJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

/** The DER bytes inside a PKCS #8 PEM (`-----BEGIN PRIVATE KEY-----`), whitespace and CRs ignored. */
export function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const match = /-----BEGIN PRIVATE KEY-----(?<body>[\s\S]+?)-----END PRIVATE KEY-----/u.exec(pem);
  const body = match?.groups?.body?.replaceAll(/\s+/gu, '');
  if (body === undefined || body === '' || !/^[A-Za-z0-9+/]+=*$/u.test(body)) {
    throw new Error('App Store Connect key: expected the .p8 file as downloaded (a PKCS #8 private key)');
  }
  return Uint8Array.from(atob(body), (char) => char.codePointAt(0) ?? 0);
}

export async function ascToken(input: AscKey & { now: Date }): Promise<string> {
  if (!KEY_ID.test(input.keyId)) throw new Error('App Store Connect key id must be 10 letters and digits');
  if (!UUID.test(input.issuerId)) throw new Error('App Store Connect issuer id must be a UUID');
  const key = await crypto.subtle
    .importKey('pkcs8', pemToPkcs8(input.privateKeyPem), { name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
    ])
    .catch(() => {
      throw new Error('App Store Connect key: the .p8 file is not a P-256 private key');
    });
  const iat = Math.floor(input.now.getTime() / 1000);
  const signingInput = `${encodeJson({ alg: 'ES256', kid: input.keyId, typ: 'JWT' })}.${encodeJson({
    iss: input.issuerId,
    iat,
    exp: iat + ASC_TOKEN_TTL_SECONDS,
    aud: 'appstoreconnect-v1',
  })}`;
  // Web Crypto's ECDSA signature is already r || s (IEEE P1363), which is what JWS ES256 wants.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}
