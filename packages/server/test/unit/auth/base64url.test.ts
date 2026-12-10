/**
 * Base64url without padding (RFC 4648 §5), as JOSE and the sealed Apple token envelope use it. The
 * decoder is strict: only the canonical encoding of some bytes decodes, so two different strings
 * never stand for the same bytes (a tampered envelope part can never decode to the original).
 */
import { describe, expect, it } from 'vitest';
import { base64UrlDecode, base64UrlEncode } from '../../../src/auth/base64url.ts';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

describe('base64url', () => {
  it('encodes without padding, with - and _ in place of + and /', () => {
    expect(base64UrlEncode(bytes())).toBe('');
    expect(base64UrlEncode(bytes(251))).toBe('-w');
    expect(base64UrlEncode(bytes(255, 255))).toBe('__8');
    expect(base64UrlEncode(bytes(251, 255, 191))).toBe('-_-_');
    expect(base64UrlEncode(new TextEncoder().encode('Nett'))).toBe('TmV0dA');
  });

  it('decodes what it encodes, for every length up to a few blocks', () => {
    for (let length = 0; length <= 40; length += 1) {
      const data = Uint8Array.from({ length }, (_, i) => (i * 37 + length) % 256);
      expect(base64UrlDecode(base64UrlEncode(data))).toStrictEqual(data);
    }
  });

  it('refuses padding, standard base64 letters, spaces and other characters', () => {
    for (const text of ['TmV0dA==', 'TmV0dA=', '+w', '/w', 'Tm V0', 'TmV0\n', 'Tm.V0', 'é']) {
      expect(() => base64UrlDecode(text)).toThrow(RangeError);
    }
  });

  it('refuses a length no bytes encode to', () => {
    expect(() => base64UrlDecode('A')).toThrow(RangeError);
    expect(() => base64UrlDecode('TmV0d')).toThrow(RangeError);
  });

  it('refuses a non-canonical encoding whose spare bits are set', () => {
    // 'TmV0dA' is "Nett"; 'TmV0dB' decodes to the same bytes in a lenient decoder.
    expect(() => base64UrlDecode('TmV0dB')).toThrow(RangeError);
    expect(() => base64UrlDecode('__9')).toThrow(RangeError);
  });

  it('never quotes the input in its error', () => {
    expect(() => base64UrlDecode('secret-value=')).toThrow(/^base64url: (?!.*secret)/u);
  });
});
