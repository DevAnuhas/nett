/**
 * App Store Connect API tokens (docs/appstore/README.md): ES256 JWTs signed with the team's API key,
 * at most 20 minutes long, audience `appstoreconnect-v1`. Signed with Web Crypto, so the scripts need
 * no dependency.
 */
import { describe, expect, it } from 'vitest';
import { ASC_TOKEN_TTL_SECONDS, ascToken, pemToPkcs8 } from '../../../../../scripts/appstore/asc-token.ts';

const KEY_ID = 'ABCDE12345';
const ISSUER_ID = '57246542-96fe-1a63-e053-0824d011072a';
const NOW = new Date('2026-12-10T01:00:00Z');
const IAT = Math.floor(NOW.getTime() / 1000);

function base64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCodePoint(byte);
  return btoa(text);
}

function fromBase64Url(part: string): Uint8Array<ArrayBuffer> {
  const text = atob(part.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(text, (char) => char.codePointAt(0) ?? 0);
}

function decodeJson(part: string): unknown {
  return JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
}

/** The three parts of a compact JWS, as strings (missing parts read as empty). */
function parts(token: string): { header: string; claims: string; signature: string } {
  const [header = '', claims = '', signature = ''] = token.split('.');
  return { header, claims, signature };
}

async function keyPair(): Promise<{ pem: string; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const lines = base64(pkcs8).match(/.{1,64}/gu) ?? [];
  return {
    pem: `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`,
    publicKey: pair.publicKey,
  };
}

async function verifies(token: string, publicKey: CryptoKey): Promise<boolean> {
  const { header, claims, signature } = parts(token);
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    fromBase64Url(signature),
    new TextEncoder().encode(`${header}.${claims}`),
  );
}

async function failureText(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return String(error);
  }
}

describe('ascToken', () => {
  it('signs an ES256 token Apple accepts: header, claims and a verifiable signature', async () => {
    const { pem, publicKey } = await keyPair();
    const token = await ascToken({ keyId: KEY_ID, issuerId: ISSUER_ID, privateKeyPem: pem, now: NOW });
    expect(decodeJson(parts(token).header)).toStrictEqual({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' });
    expect(decodeJson(parts(token).claims)).toStrictEqual({
      iss: ISSUER_ID,
      iat: IAT,
      exp: IAT + ASC_TOKEN_TTL_SECONDS,
      aud: 'appstoreconnect-v1',
    });
    await expect(verifies(token, publicKey)).resolves.toBe(true);
  });

  it("lives under Apple's 20-minute ceiling", () => {
    expect(ASC_TOKEN_TTL_SECONDS).toBeGreaterThan(0);
    expect(ASC_TOKEN_TTL_SECONDS).toBeLessThanOrEqual(20 * 60);
  });

  it('accepts the .p8 file as Apple downloads it (CRLF, surrounding blank lines)', async () => {
    const { pem } = await keyPair();
    const p8 = `\r\n${pem.replaceAll('\n', '\r\n')}\r\n`;
    await expect(
      ascToken({ keyId: KEY_ID, issuerId: ISSUER_ID, privateKeyPem: p8, now: NOW }),
    ).resolves.toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/u);
  });

  it.each([
    ['a key id that is not 10 letters and digits', { keyId: 'short' }],
    ['a key id with punctuation', { keyId: 'ABCDE-1234' }],
    ['an issuer id that is not a UUID', { issuerId: 'not-a-uuid' }],
  ])('refuses %s before signing', async (_label, override) => {
    const { pem } = await keyPair();
    await expect(
      ascToken({ keyId: KEY_ID, issuerId: ISSUER_ID, privateKeyPem: pem, now: NOW, ...override }),
    ).rejects.toThrow(/App Store Connect/u);
  });

  it('refuses text that is not a PKCS #8 PEM key, without echoing it', async () => {
    const secretish = 'this-is-not-a-key-0123456789';
    const text = await failureText(
      ascToken({ keyId: KEY_ID, issuerId: ISSUER_ID, privateKeyPem: secretish, now: NOW }),
    );
    expect(text).toMatch(/App Store Connect key/u);
    expect(text).not.toContain(secretish);
  });

  it('pemToPkcs8 strips the armour and whitespace only', () => {
    const bytes = pemToPkcs8('-----BEGIN PRIVATE KEY-----\nAAEC\nAwQ=\n-----END PRIVATE KEY-----');
    expect([...bytes]).toStrictEqual([0, 1, 2, 3, 4]);
  });
});
