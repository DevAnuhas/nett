/**
 * Base64url without padding (RFC 4648 §5), as JOSE and the sealed Apple token envelope use it.
 * Runtime-agnostic (btoa/atob are Web APIs in Node and Deno).
 *
 * The decoder is strict: it accepts only the canonical encoding of some bytes (no padding, no
 * standard-base64 letters, no whitespace, no spare bits set), so two different strings never stand
 * for the same bytes. Its errors never quote the input.
 */

const ALPHABET = /^[A-Za-z0-9_-]*$/u;

export function base64UrlEncode(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCodePoint(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/[=]+$/u, '');
}

/** The bytes `text` encodes. RangeError for anything but a canonical unpadded base64url string. */
export function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> {
  // A length of 1 more than a multiple of 4 is never an encoding (6 bits make no byte).
  if (!ALPHABET.test(text) || text.length % 4 === 1) throw new RangeError('base64url: not base64url');
  const padded = text.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (char) => char.codePointAt(0) ?? 0);
  // Spare bits in the last character would let another string decode to the same bytes.
  if (base64UrlEncode(bytes) !== text) throw new RangeError('base64url: not the canonical encoding');
  return bytes;
}
