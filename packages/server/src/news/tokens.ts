/**
 * The `news` function's secrets in use (docs/email.md, D-189, D-190). Web Crypto only (Node + Deno).
 *
 * - A confirmation token is 32 random bytes as URL-safe base64 (43 characters), sent once in the
 *   email and stored only as its SHA-256.
 * - An address is matched by the SHA-256 of its lowercase form, which the database can compute
 *   itself (nett.news_email_hash) to match an account's confirmed address.
 * - An IP is kept only as an HMAC under NEWS_TOKEN_SECRET: a plain hash of an IPv4 address is
 *   reversed by trying all four billion.
 * - An unsubscribe link carries the subscriber's id and an HMAC of it under NEWS_TOKEN_SECRET, so it
 *   needs no stored row and works for as long as the subscriber exists.
 */
import { sha256Hex } from '../platform/tokens.ts';

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const MAC = /^[A-Za-z0-9_-]{43}$/u;

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += HEX[b] ?? '';
  return out;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/[=]+$/u, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const padded = text
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.codePointAt(0) ?? 0);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (secret.length < 32) throw new RangeError('news: the token secret must be 32 characters or more');
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await hmacKey(secret);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

/** A fresh confirmation token: 32 random bytes, URL-safe base64. */
export function newConfirmToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** What the database stores for a token. */
export async function tokenHash(token: string): Promise<string> {
  return sha256Hex(token);
}

/** What the database stores to match an address (it is already normalized: lowercase). */
export async function emailHash(email: string): Promise<string> {
  return sha256Hex(email.toLowerCase());
}

/** What the database stores for the IP a signup came from (null: unknown, one shared bucket). */
export async function ipKey(secret: string, ip: string | null): Promise<string> {
  return hex(await hmac(secret, `news-ip:${ip ?? 'unknown'}`));
}

/** The token in a subscriber's unsubscribe links: `<subscriber id>.<HMAC of it>`. */
export async function unsubscribeToken(secret: string, subscriberId: string): Promise<string> {
  const id = subscriberId.toLowerCase();
  if (!UUID.test(id)) throw new RangeError('news: not a subscriber id');
  return `${id}.${base64Url(await hmac(secret, `news-unsubscribe:${id}`))}`;
}

/** The subscriber an unsubscribe token names, when its HMAC is ours; null for anything else. */
export async function readUnsubscribeToken(secret: string, token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || token.length > 100) return null;
  const [id, mac, ...rest] = token.split('.');
  if (id === undefined || mac === undefined || rest.length > 0 || !UUID.test(id) || !MAC.test(mac)) {
    return null;
  }
  const key = await hmacKey(secret);
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    fromBase64Url(mac),
    new TextEncoder().encode(`news-unsubscribe:${id}`),
  );
  return ok ? id : null;
}
