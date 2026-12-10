/**
 * The one ES256 signer (auth/es256-jwt.ts): Sign in with Apple's client secrets and the App Store
 * Connect token both sign through it. Every key here is made for the test.
 */
import { describe, expect, it } from 'vitest';
import { base64UrlDecode } from '../../../src/auth/base64url.ts';
import { es256Jwt, importEs256Key, pemToPkcs8 } from '../../../src/auth/es256-jwt.ts';

function pem(der: Uint8Array): string {
  let text = '';
  for (const byte of der) text += String.fromCodePoint(byte);
  const lines = btoa(text).match(/.{1,64}/gu) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

function jsonPart(part: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
}

describe('pemToPkcs8', () => {
  it('strips the armour and whitespace only', () => {
    const bytes = pemToPkcs8('-----BEGIN PRIVATE KEY-----\nAAEC\nAwQ=\n-----END PRIVATE KEY-----');
    expect([...bytes]).toStrictEqual([0, 1, 2, 3, 4]);
  });

  it('accepts CRLF and blank lines around the key, as a downloaded .p8 has', () => {
    const bytes = pemToPkcs8(
      '\r\n-----BEGIN PRIVATE KEY-----\r\nAAEC\r\nAwQ=\r\n-----END PRIVATE KEY-----\r\n',
    );
    expect([...bytes]).toStrictEqual([0, 1, 2, 3, 4]);
  });
});

describe('a key that is not one', () => {
  it.each([
    ['no armour', 'MIGHAgEA'],
    ['an empty body', '-----BEGIN PRIVATE KEY-----\n\n-----END PRIVATE KEY-----'],
    ['a body no base64 decoder reads', '-----BEGIN PRIVATE KEY-----\nA\n-----END PRIVATE KEY-----'],
    ['padding in the wrong place', '-----BEGIN PRIVATE KEY-----\nAAAA=====\n-----END PRIVATE KEY-----'],
  ])('is a RangeError from pemToPkcs8: %s', (_label, text) => {
    expect(() => pemToPkcs8(text)).toThrow(RangeError);
  });

  it('is a RangeError from importEs256Key when the bytes are not a P-256 key, never quoting them', async () => {
    const error: unknown = await importEs256Key(
      '-----BEGIN PRIVATE KEY-----\nAAECAwQ=\n-----END PRIVATE KEY-----',
    ).catch((error_: unknown) => error_);
    expect({ range: error instanceof RangeError, quotes: String(error).includes('AAECAwQ') }).toStrictEqual({
      range: true,
      quotes: false,
    });
  });
});

describe('es256Jwt', () => {
  it('signs the header and claims as given, with a signature the public key verifies', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ]);
    const key = await importEs256Key(
      pem(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))),
    );
    const token = await es256Jwt({ alg: 'ES256', kid: 'K', typ: 'JWT' }, { sub: 'someone', iat: 1 }, key);
    const [header = '', claims = '', signature = ''] = token.split('.');
    const verifies = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.publicKey,
      base64UrlDecode(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    );
    expect({ header: jsonPart(header), claims: jsonPart(claims), verifies }).toStrictEqual({
      header: { alg: 'ES256', kid: 'K', typ: 'JWT' },
      claims: { sub: 'someone', iat: 1 },
      verifies: true,
    });
  });
});
