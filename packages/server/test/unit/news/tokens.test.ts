/**
 * The news function's tokens (packages/server/src/news/tokens.ts): confirmation tokens, the hashes
 * the database keeps, IP keys and unsubscribe links. Synthetic secrets only.
 */
import { isNewsToken } from '@nett/core/news.ts';
import { describe, expect, it } from 'vitest';
import {
  emailHash,
  ipKey,
  newConfirmToken,
  readUnsubscribeToken,
  tokenHash,
  unsubscribeToken,
} from '../../../src/news/tokens.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';

const SECRET = 'test-news-token-secret-0123456789abcdef';
const OTHER = 'another-news-token-secret-0123456789abcd';
const SUBSCRIBER = '0d6c8e1a-2b3c-4d5e-8f90-1a2b3c4d5e6f';

/** The text with its first character changed (the last base64 character's low bits are padding). */
function firstCharChanged(text: string): string {
  return `${text.startsWith('A') ? 'B' : 'A'}${text.slice(1)}`;
}

describe('confirmation tokens', () => {
  it('are 43 URL-safe characters, each new, stored as their SHA-256', async () => {
    const tokens = Array.from({ length: 50 }, () => newConfirmToken());
    expect(tokens.every((t) => isNewsToken(t))).toBe(true);
    expect(new Set(tokens).size).toBe(50);
    const [first] = tokens;
    const expected = await sha256Hex(String(first));
    await expect(tokenHash(String(first))).resolves.toBe(expected);
  });
});

describe('hashes and keys', () => {
  it('hashes an address in its lowercase form', async () => {
    const expected = await sha256Hex('reader@nett.test');
    await expect(emailHash('Reader@Nett.Test')).resolves.toBe(expected);
  });

  it('keys an IP under the secret: the same IP the same key, another IP or secret another', async () => {
    const keys = await Promise.all([
      ipKey(SECRET, '192.0.2.10'),
      ipKey(SECRET, '192.0.2.10'),
      ipKey(SECRET, '192.0.2.11'),
      ipKey(OTHER, '192.0.2.10'),
      ipKey(SECRET, null),
    ]);
    expect(keys.every((k) => /^[0-9a-f]{64}$/u.test(k))).toBe(true);
    expect([keys[0] === keys[1], new Set(keys).size]).toStrictEqual([true, 4]);
    expect(keys[0]).not.toBe(await sha256Hex('192.0.2.10'));
  });

  it('refuses a secret too short to be one', async () => {
    await expect(ipKey('short', '192.0.2.10')).rejects.toThrow(RangeError);
  });
});

describe('unsubscribe tokens', () => {
  it('name their subscriber, and only under the secret that made them', async () => {
    const token = await unsubscribeToken(SECRET, SUBSCRIBER.toUpperCase());
    expect(token.startsWith(`${SUBSCRIBER}.`)).toBe(true);
    await expect(
      Promise.all([readUnsubscribeToken(SECRET, token), readUnsubscribeToken(OTHER, token)]),
    ).resolves.toStrictEqual([SUBSCRIBER, null]);
  });

  it('refuse a changed id or MAC, and anything that is not one', async () => {
    const token = await unsubscribeToken(SECRET, SUBSCRIBER);
    const [, mac] = token.split('.');
    const otherId = '0d6c8e1a-2b3c-4d5e-8f90-1a2b3c4d5e70';
    const flipped = `${SUBSCRIBER}.${firstCharChanged(String(mac))}`;
    await expect(
      Promise.all(
        [
          `${otherId}.${String(mac)}`,
          flipped,
          `${token}.extra`,
          SUBSCRIBER,
          '',
          42,
          null,
          `not-a-uuid.${String(mac)}`,
          `${SUBSCRIBER}.short`,
          `${token}${'x'.repeat(100)}`,
        ].map(async (t) => readUnsubscribeToken(SECRET, t)),
      ),
    ).resolves.toStrictEqual(Array.from({ length: 10 }, () => null));
  });

  it('refuse to make a token for something that is not a subscriber id', async () => {
    await expect(unsubscribeToken(SECRET, 'not-an-id')).rejects.toThrow(RangeError);
  });
});
