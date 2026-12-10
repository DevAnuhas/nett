/**
 * Sealing Sign in with Apple refresh tokens before they are stored (docs/sign-in-providers.md §4.2,
 * D-186). Any writer needs only the public key (committed: apple-seal-public.ts); only the Supabase
 * functions hold the private keys (APPLE_TOKEN_SEAL_PRIVATE), so a database dump or a leaked runtime
 * URL yields nothing that can revoke, or sign anyone in.
 *
 * ECIES on Web Crypto, runtime-agnostic (Node and Deno):
 * - an ephemeral P-256 key pair per token, and ECDH with the recipient's public key;
 * - HKDF-SHA256 over the shared secret, salt: the ephemeral public key as an uncompressed point
 *   (65 bytes), info: `nett-apple-token-v1`, to an AES-256-GCM key;
 * - a random 96-bit IV, and as associated data the UTF-8 bytes of `<owner id>\n<client id>` (the
 *   owner id lowercased), so a sealed token opens only for the owner and client id it was issued to.
 *
 * The envelope is `v1.<kid>.<ephemeral public key>.<iv>.<ciphertext and tag>`, each part base64url
 * without padding. The kid names the key pair, so a rotation adds a pair and old envelopes still open
 * while their private key is kept. Nothing here logs, and no error quotes a token, a key or an
 * envelope.
 */
import { isUuid } from '../platform/validate.ts';
import { base64UrlDecode, base64UrlEncode } from './base64url.ts';

export const SEAL_VERSION = 'v1';
/** HKDF's info: names the scheme and its version, so a key derived here is never reused elsewhere. */
export const SEAL_INFO = 'nett-apple-token-v1';
/**
 * The longest token kept. Apple's are well under 200 characters. The cap keeps every envelope, and
 * so every `apple_token` follow-up subject, inside what a Postgres btree key can hold (about 2704
 * bytes; random base64url does not compress): a longer one would fail to queue on every deletion
 * and leave the account undeletable.
 */
export const MAX_TOKEN_LENGTH = 1024;
/**
 * The longest envelope opened or stored: a 1024-character token under a 64-character key id seals
 * to 1560. The table holds the same limit, and with the owner id and a 255-character client id the
 * follow-up subject stays at 2293 bytes at most.
 */
export const MAX_ENVELOPE_LENGTH = 2000;

/** A seal key pair's public half and its id, as apple-seal-public.ts commits it. */
export interface SealPublicKey {
  kid: string;
  /** A P-256 public JWK: kty, crv, x and y only. */
  jwk: JsonWebKey;
}

/** Whom a sealed token belongs to: it opens only with the same two. */
export interface SealContext {
  ownerId: string;
  /** The client id Apple issued the token to: the app's bundle id or the web's Services ID. */
  clientId: string;
}

/** Why an envelope did not open. Never carries the envelope, a key or the token. */
export type SealErrorCode = 'malformed' | 'unsupported_version' | 'unknown_key' | 'not_opened';

const MESSAGES: Readonly<Record<SealErrorCode, string>> = {
  malformed: 'the envelope is not one',
  unsupported_version: 'the envelope’s version is not v1',
  unknown_key: 'no private key for the envelope’s key id',
  not_opened: 'the envelope does not open with this key, owner and client id',
};

export class SealError extends Error {
  override name = 'SealError';
  readonly code: SealErrorCode;

  constructor(code: SealErrorCode) {
    super(`apple seal: ${MESSAGES[code]}`);
    this.code = code;
  }
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const KID = /^[A-Za-z0-9_-]{1,64}$/u;
/** A bundle id or Services ID: reverse-DNS letters, digits, dots and hyphens, 1-255 characters. */
const CLIENT_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/u;
/** Printable ASCII, no spaces: what Apple's tokens are made of, and what a form field carries safely. */
const TOKEN = new RegExp(`^[\\x21-\\x7E]{1,${MAX_TOKEN_LENGTH}}$`, 'u');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const POINT_BYTES = 65;
const UNCOMPRESSED = 0x04;

/** Whether `value` can be a Sign in with Apple client id (a bundle id or a Services ID). */
export function isAppleClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID.test(value);
}

/** Whether `value` is a token this module can seal: 1 to 1024 printable ASCII characters, no spaces. */
export function isSealableToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value);
}

/** Whether `value` can name a seal key pair (it sits between dots in the envelope). */
export function isSealKid(value: unknown): value is string {
  return typeof value === 'string' && KID.test(value);
}

function associatedData(context: SealContext): Uint8Array<ArrayBuffer> {
  if (!isUuid(context.ownerId)) throw new RangeError('apple seal: the owner id is not a UUID');
  if (!isAppleClientId(context.clientId)) throw new RangeError('apple seal: the client id is not one');
  return new TextEncoder().encode(`${context.ownerId.toLowerCase()}\n${context.clientId}`);
}

/** The recipient's public key, refusing anything that carries a private part. */
async function importRecipient(jwk: JsonWebKey): Promise<CryptoKey> {
  if (jwk.d !== undefined) throw new RangeError('apple seal: expected a public key, got a private one');
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') {
    throw new RangeError('apple seal: the public key is not a P-256 key');
  }
  try {
    return await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y },
      ECDH,
      true,
      [],
    );
  } catch {
    throw new RangeError('apple seal: the public key is not a P-256 key');
  }
}

/** The AES-256-GCM key both sides derive: ECDH, then HKDF-SHA256 salted with the ephemeral point. */
async function contentKey(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
  ephemeralPoint: Uint8Array<ArrayBuffer>,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: ephemeralPoint, info: new TextEncoder().encode(SEAL_INFO) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

/** Seals `token` for the owner and client id with the public key named `kid`: a v1 envelope. */
export async function seal(
  token: string,
  context: SealContext,
  publicKey: JsonWebKey,
  kid: string,
): Promise<string> {
  if (!isSealableToken(token)) {
    throw new RangeError(`apple seal: a token is 1 to ${MAX_TOKEN_LENGTH} printable ASCII characters`);
  }
  if (!isSealKid(kid)) throw new RangeError('apple seal: the key id is 1 to 64 letters, digits, _ or -');
  const additionalData = associatedData(context);
  const recipient = await importRecipient(publicKey);
  const ephemeral = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const key = await contentKey(ephemeral.privateKey, recipient, point, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    new TextEncoder().encode(token),
  );
  return [
    SEAL_VERSION,
    kid,
    base64UrlEncode(point),
    base64UrlEncode(iv),
    base64UrlEncode(new Uint8Array(sealed)),
  ].join('.');
}

interface Envelope {
  kid: string;
  point: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  sealed: Uint8Array<ArrayBuffer>;
}

function decodedPart(part: string): Uint8Array<ArrayBuffer> {
  try {
    return base64UrlDecode(part);
  } catch {
    throw new SealError('malformed');
  }
}

/** The envelope's parts, checked for shape only: nothing here proves it authentic. */
function parse(envelope: string): Envelope {
  if (envelope.length > MAX_ENVELOPE_LENGTH) throw new SealError('malformed');
  const parts = envelope.split('.');
  if (parts.length !== 5) throw new SealError('malformed');
  const [version, kid = '', point = '', iv = '', sealed = ''] = parts;
  if (version !== SEAL_VERSION) throw new SealError('unsupported_version');
  if (!isSealKid(kid)) throw new SealError('malformed');
  const decoded = { kid, point: decodedPart(point), iv: decodedPart(iv), sealed: decodedPart(sealed) };
  const pointOk = decoded.point.length === POINT_BYTES && decoded.point[0] === UNCOMPRESSED;
  if (!pointOk || decoded.iv.length !== IV_BYTES || decoded.sealed.length <= TAG_BYTES) {
    throw new SealError('malformed');
  }
  return decoded;
}

/**
 * Opens a v1 envelope for the owner and client id with the private key its kid names. SealError
 * (`malformed`, `unsupported_version`, `unknown_key`, `not_opened`) when it cannot; RangeError for an
 * owner or client id that could never have sealed anything.
 */
export async function open(
  envelope: string,
  context: SealContext,
  privateKeysByKid: Readonly<Record<string, JsonWebKey>>,
): Promise<string> {
  const additionalData = associatedData(context);
  const parsed = parse(envelope);
  // Own keys only: a kid such as `constructor` must never reach the prototype.
  const jwk = Object.hasOwn(privateKeysByKid, parsed.kid) ? privateKeysByKid[parsed.kid] : undefined;
  if (jwk === undefined) throw new SealError('unknown_key');
  try {
    const privateKey = await crypto.subtle.importKey('jwk', jwk, ECDH, false, ['deriveBits']);
    const ephemeral = await crypto.subtle.importKey('raw', parsed.point, ECDH, true, []);
    const key = await contentKey(privateKey, ephemeral, parsed.point, 'decrypt');
    const token = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: parsed.iv, additionalData },
      key,
      parsed.sealed,
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(token);
  } catch {
    // A wrong key, owner or client id, a tampered part, or a point off the curve: all one answer.
    throw new SealError('not_opened');
  }
}
