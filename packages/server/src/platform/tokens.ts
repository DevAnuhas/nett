/**
 * Bearer secrets for devices (`nett_dev_` + 32 base62) and agents (`nett_pat_` + 40 base62).
 * Generated from crypto.getRandomValues with rejection sampling (no modulo bias), stored only as
 * a hex sha256 plus a short display prefix, shown to the user once. Web Crypto only (Node + Deno).
 */

export const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const TOKEN_KINDS = {
  device: { prefix: 'nett_dev_', length: 32 },
  agent: { prefix: 'nett_pat_', length: 40 },
} as const;
export type TokenKind = keyof typeof TOKEN_KINDS;

/** Characters of the token kept for display (matches `token_prefix` in the schema: 12). */
export const DISPLAY_PREFIX_LENGTH = 12;

/** Largest multiple of 62 that fits in a byte: bytes >= 248 are rejected to keep the draw uniform. */
const UNBIASED_LIMIT = 248;

/** `length` uniformly random base62 characters. */
export function randomBase62(length: number): string {
  if (!Number.isSafeInteger(length) || length <= 0) throw new RangeError(`invalid length: ${length}`);
  let out = '';
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array((length - out.length) * 2));
    for (const b of bytes) {
      if (b >= UNBIASED_LIMIT) continue;
      out += BASE62.charAt(b % 62);
      if (out.length === length) break;
    }
  }
  return out;
}

export function generateToken(kind: TokenKind): string {
  const { prefix, length } = TOKEN_KINDS[kind];
  return `${prefix}${randomBase62(length)}`;
}

const SHAPES: Record<TokenKind, RegExp> = {
  device: /^nett_dev_[0-9A-Za-z]{32}$/u,
  agent: /^nett_pat_[0-9A-Za-z]{40}$/u,
};

/** True when `token` has exactly the shape `generateToken(kind)` produces. */
export function isTokenShape(kind: TokenKind, token: string): boolean {
  return SHAPES[kind].test(token);
}

export function displayPrefix(token: string): string {
  return token.slice(0, DISPLAY_PREFIX_LENGTH);
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let out = '';
  for (const b of digest) out += HEX[b] ?? '';
  return out;
}

/**
 * The credential from an `Authorization: Bearer <token>` header. Scheme is case-insensitive
 * (RFC 7235); anything else (missing, other scheme, empty, whitespace inside) is null.
 */
export function bearerToken(header: string | null | undefined): string | null {
  if (header === null || header === undefined) return null;
  const match = /^Bearer[ ]+(?<token>[^\s]+)[ ]*$/iu.exec(header);
  return match?.groups?.token ?? null;
}

/**
 * Constant-time string comparison for shared secrets (CRON_SECRET). Both inputs are hashed first,
 * so the work depends on neither the length nor the content of the secret, and every digest
 * character is compared (no early exit).
 */
export async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let mismatches = 0;
  for (let i = 0; i < ha.length; i += 1) mismatches += Number(ha[i] !== hb[i]);
  return mismatches === 0;
}
