/**
 * Sealing Apple refresh tokens (docs/sign-in-providers.md §4.2, D-186): ECIES on Web Crypto, an
 * ephemeral P-256 key per token, ECDH with the functions' public key, HKDF-SHA256 (salt: the
 * ephemeral public key, uncompressed; info `nett-apple-token-v1`) to AES-256-GCM with a random
 * 96-bit IV, and the owner id and client id as associated data. The envelope is
 * `v1.<kid>.<epk>.<iv>.<ct>`, each part base64url. Every key here is made for the test.
 */
import { describe, expect, it } from 'vitest';
import { base64UrlDecode, base64UrlEncode } from '../../../src/auth/base64url.ts';
import {
  MAX_ENVELOPE_LENGTH,
  MAX_TOKEN_LENGTH,
  SealError,
  open,
  seal,
} from '../../../src/auth/apple-seal.ts';
import type { SealContext } from '../../../src/auth/apple-seal.ts';

const OWNER = '6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5e6f';
const OTHER_OWNER = '0a9b8c7d-6e5f-4a3b-8c1d-2e3f4a5b6c7d';
const APP = 'com.nettsavings.app';
const WEB = 'com.nettsavings.app.web';
const CONTEXT: SealContext = { ownerId: OWNER, clientId: APP };
/** A synthetic token in the shape Apple's refresh tokens take. */
const TOKEN = 'r0a1b2c3d4e5f60718293a4b5c6d7e8f9.0.srzq.SyntheticRefreshToken-abc_123';

interface TestKey {
  kid: string;
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
}

async function testKey(kid: string): Promise<TestKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { kid, publicJwk, privateJwk };
}

function keysOf(...keys: TestKey[]): Record<string, JsonWebKey> {
  return Object.fromEntries(keys.map((k) => [k.kid, k.privateJwk]));
}

/** What a call ended in: the SealError's code, another error's name, or 'opened'. */
async function outcome(pending: Promise<unknown>): Promise<string> {
  try {
    await pending;
    return 'opened';
  } catch (error) {
    if (error instanceof SealError) return error.code;
    return error instanceof Error ? error.name : 'unknown';
  }
}

function parts(envelope: string): string[] {
  return envelope.split('.');
}

/** Part `index` of the envelope (0 version, 1 kid, 2 ephemeral key, 3 IV, 4 ciphertext). */
function part(envelope: string, index: number): string {
  return parts(envelope)[index] ?? '';
}

/** The envelope with part `index` replaced. */
function withPart(envelope: string, index: number, value: string): string {
  const list = parts(envelope);
  list[index] = value;
  return list.join('.');
}

/**
 * The encoded part with one byte changed, still canonical base64url. `at` counts from the end when
 * negative. The default, the fifth byte, is past the point's 0x04 prefix, so a changed ephemeral
 * key stays well-formed and only its value differs.
 */
function changed(encoded: string, at = 4): string {
  const data = base64UrlDecode(encoded);
  const index = at < 0 ? data.length + at : at;
  data[index] = ((data[index] ?? 0) + 1) % 256;
  return base64UrlEncode(data);
}

/** A 65-byte uncompressed point whose coordinates are not on P-256. */
function offCurvePoint(): string {
  const point = new Uint8Array(65).fill(7);
  point[0] = 0x04;
  return base64UrlEncode(point);
}

describe('seal and open', () => {
  it('opens what it sealed, with the same owner and client id', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    await expect(open(envelope, CONTEXT, keysOf(key))).resolves.toBe(TOKEN);
  });

  it('makes a v1 envelope naming its key, with an uncompressed ephemeral key, a 96-bit IV and a tag', async () => {
    const key = await testKey('kid_2026-12_a');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    expect(envelope).toMatch(/^v1\.kid_2026-12_a\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u);
    const point = base64UrlDecode(part(envelope, 2));
    expect({ length: point.length, prefix: point[0] }).toStrictEqual({ length: 65, prefix: 0x04 });
    expect({
      iv: base64UrlDecode(part(envelope, 3)).length,
      sealed: base64UrlDecode(part(envelope, 4)).length,
    }).toStrictEqual({ iv: 12, sealed: new TextEncoder().encode(TOKEN).length + 16 });
    expect(envelope).not.toContain(TOKEN);
  });

  it('seals one token differently every time: a new ephemeral key, IV and ciphertext', async () => {
    const key = await testKey('k1');
    const first = parts(await seal(TOKEN, CONTEXT, key.publicJwk, key.kid));
    const second = parts(await seal(TOKEN, CONTEXT, key.publicJwk, key.kid));
    const same = [2, 3, 4].filter((index) => first[index] === second[index]);
    expect(same).toStrictEqual([]);
  });

  it('refuses to open for another owner or another client id', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    await expect(outcome(open(envelope, { ownerId: OTHER_OWNER, clientId: APP }, keysOf(key)))).resolves.toBe(
      'not_opened',
    );
    await expect(outcome(open(envelope, { ownerId: OWNER, clientId: WEB }, keysOf(key)))).resolves.toBe(
      'not_opened',
    );
  });

  it('reads the owner id in any case, as Postgres and Auth may spell it', async () => {
    const key = await testKey('k1');
    const envelope = await seal(
      TOKEN,
      { ownerId: OWNER.toUpperCase(), clientId: APP },
      key.publicJwk,
      key.kid,
    );
    await expect(open(envelope, CONTEXT, keysOf(key))).resolves.toBe(TOKEN);
  });

  it('refuses every tampered part: the ephemeral key, the IV and the ciphertext', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    const tampered = [
      withPart(envelope, 2, changed(part(envelope, 2))),
      withPart(envelope, 3, changed(part(envelope, 3))),
      withPart(envelope, 4, changed(part(envelope, 4))),
      withPart(envelope, 4, changed(part(envelope, 4), -1)),
    ];
    const results = await Promise.all(tampered.map(async (bad) => outcome(open(bad, CONTEXT, keysOf(key)))));
    expect(results).toStrictEqual(['not_opened', 'not_opened', 'not_opened', 'not_opened']);
  });

  it('refuses an envelope relabelled with another key it holds', async () => {
    const first = await testKey('k1');
    const second = await testKey('k2');
    const envelope = await seal(TOKEN, CONTEXT, first.publicJwk, first.kid);
    await expect(outcome(open(withPart(envelope, 1, 'k2'), CONTEXT, keysOf(first, second)))).resolves.toBe(
      'not_opened',
    );
  });

  it('refuses a key id it does not hold, naming no key', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    await expect(outcome(open(envelope, CONTEXT, {}))).resolves.toBe('unknown_key');
    await expect(outcome(open(envelope, CONTEXT, keysOf(await testKey('k9'))))).resolves.toBe('unknown_key');
  });

  it('never takes a key id from the prototype', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    for (const kid of ['constructor', '__proto__', 'toString']) {
      // oxlint-disable-next-line no-await-in-loop -- one name at a time
      await expect(outcome(open(withPart(envelope, 1, kid), CONTEXT, keysOf(key)))).resolves.toBe(
        'unknown_key',
      );
    }
  });

  it('opens envelopes sealed with an older key after a rotation, while that key is kept', async () => {
    const old = await testKey('k1');
    const current = await testKey('k2');
    const before = await seal(TOKEN, CONTEXT, old.publicJwk, old.kid);
    const after = await seal(`${TOKEN}-new`, CONTEXT, current.publicJwk, current.kid);
    await expect(open(before, CONTEXT, keysOf(old, current))).resolves.toBe(TOKEN);
    await expect(open(after, CONTEXT, keysOf(old, current))).resolves.toBe(`${TOKEN}-new`);
    await expect(outcome(open(before, CONTEXT, keysOf(current)))).resolves.toBe('unknown_key');
  });

  it('refuses any version but v1', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    for (const version of ['v2', 'v0', 'V1', 'v', '1', '']) {
      // oxlint-disable-next-line no-await-in-loop -- one version at a time
      await expect(outcome(open(withPart(envelope, 0, version), CONTEXT, keysOf(key)))).resolves.toBe(
        'unsupported_version',
      );
    }
  });

  it('refuses malformed envelopes before touching a key', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    const epk = part(envelope, 2);
    const iv = part(envelope, 3);
    const ct = part(envelope, 4);
    const shortPoint = base64UrlEncode(base64UrlDecode(epk).slice(0, 33));
    const compressedPrefix = base64UrlEncode(Uint8Array.from([0x02, ...base64UrlDecode(epk).slice(1)]));
    const cases = [
      '',
      'v1',
      `v1.k1.${epk}.${iv}`,
      `${envelope}.extra`,
      withPart(envelope, 2, `${epk}=`),
      withPart(envelope, 2, shortPoint),
      withPart(envelope, 2, compressedPrefix),
      withPart(envelope, 3, base64UrlEncode(base64UrlDecode(iv).slice(0, 11))),
      withPart(envelope, 4, base64UrlEncode(base64UrlDecode(ct).slice(0, 16))),
      withPart(envelope, 4, `${ct.slice(0, -1)}+`),
      withPart(envelope, 1, ''),
      withPart(envelope, 1, 'k 1'),
    ];
    const results = await Promise.all(cases.map(async (bad) => outcome(open(bad, CONTEXT, keysOf(key)))));
    expect(results).toStrictEqual(cases.map(() => 'malformed'));
  });

  it('refuses an ephemeral key that is not a point on the curve', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    await expect(outcome(open(withPart(envelope, 2, offCurvePoint()), CONTEXT, keysOf(key)))).resolves.toBe(
      'not_opened',
    );
  });

  it('refuses to open with a key that is not a P-256 private key', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    await expect(outcome(open(envelope, CONTEXT, { k1: key.publicJwk }))).resolves.toBe('not_opened');
    await expect(outcome(open(envelope, CONTEXT, { k1: { kty: 'oct', k: 'AAAA' } }))).resolves.toBe(
      'not_opened',
    );
  });

  it('refuses tokens it could not keep: empty, too long, or not printable ASCII', async () => {
    const key = await testKey('k1');
    for (const token of ['', ' ', 'a b', 'tab\there', 'line\n', 'é', 'x'.repeat(1025)]) {
      // oxlint-disable-next-line no-await-in-loop -- one token at a time
      await expect(outcome(seal(token, CONTEXT, key.publicJwk, key.kid))).resolves.toBe('RangeError');
    }
    await expect(seal('x'.repeat(1024), CONTEXT, key.publicJwk, key.kid)).resolves.toMatch(/^v1\./u);
  });

  it('keeps the longest token, under the longest key id, inside the longest envelope it opens', async () => {
    const key = await testKey('k'.repeat(64));
    const envelope = await seal('~'.repeat(MAX_TOKEN_LENGTH), CONTEXT, key.publicJwk, key.kid);
    expect({ length: envelope.length, fits: envelope.length <= MAX_ENVELOPE_LENGTH }).toStrictEqual({
      length: 1560,
      fits: true,
    });
    await expect(open(envelope, CONTEXT, keysOf(key))).resolves.toHaveLength(MAX_TOKEN_LENGTH);
  });

  it('refuses an envelope longer than any it makes, before touching a key', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    const padded = withPart(envelope, 4, `${part(envelope, 4)}${'A'.repeat(MAX_ENVELOPE_LENGTH)}`);
    await expect(outcome(open(padded, CONTEXT, keysOf(key)))).resolves.toBe('malformed');
  });

  it('refuses an owner that is not a UUID and a client id that is not one', async () => {
    const key = await testKey('k1');
    const bad: SealContext[] = [
      { ownerId: 'not-a-uuid', clientId: APP },
      { ownerId: OWNER, clientId: '' },
      { ownerId: OWNER, clientId: 'com.nettsavings.app\nx' },
      { ownerId: OWNER, clientId: 'com nettsavings' },
      { ownerId: OWNER, clientId: 'a'.repeat(256) },
    ];
    for (const context of bad) {
      // oxlint-disable-next-line no-await-in-loop -- one context at a time
      await expect(outcome(seal(TOKEN, context, key.publicJwk, key.kid))).resolves.toBe('RangeError');
    }
    await expect(outcome(open('v1.k1.AA.AA.AA', { ownerId: 'nope', clientId: APP }, {}))).resolves.toBe(
      'RangeError',
    );
  });

  it('refuses a key id that could not sit in the envelope', async () => {
    const key = await testKey('k1');
    for (const kid of ['', 'a.b', 'a b', 'x'.repeat(65)]) {
      // oxlint-disable-next-line no-await-in-loop -- one key id at a time
      await expect(outcome(seal(TOKEN, CONTEXT, key.publicJwk, kid))).resolves.toBe('RangeError');
    }
  });

  it('refuses to seal with a private key, so a private half can never be committed as the public one', async () => {
    const key = await testKey('k1');
    await expect(outcome(seal(TOKEN, CONTEXT, key.privateJwk, key.kid))).resolves.toBe('RangeError');
  });

  it('never quotes the token or a key in its errors', async () => {
    const key = await testKey('k1');
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    const errors: unknown[] = [];
    for (const attempt of [
      async () => open(envelope, { ownerId: OTHER_OWNER, clientId: APP }, keysOf(key)),
      async () => open(withPart(envelope, 0, 'v2'), CONTEXT, keysOf(key)),
      async () => open(envelope, CONTEXT, {}),
      async () => seal(`${TOKEN} `, CONTEXT, key.publicJwk, key.kid),
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- collecting each failure
      errors.push(await attempt().catch((error: unknown) => error));
    }
    expect(errors).toHaveLength(4);
    expect(errors.every((error) => error instanceof Error)).toBe(true);
    const text = errors.map(String).join('\n');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(String(key.privateJwk.d));
    expect(text).not.toContain(envelope);
  });
});
