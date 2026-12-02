import { assert, asyncProperty, string } from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BASE62,
  bearerToken,
  displayPrefix,
  generateToken,
  isTokenShape,
  randomBase62,
  sha256Hex,
  timingSafeEqualText,
} from '../../../src/platform/tokens.ts';

describe('token generation', () => {
  it('produces device tokens of the documented shape', () => {
    const token = generateToken('device');
    expect(token).toMatch(/^nett_dev_[0-9A-Za-z]{32}$/u);
    expect(isTokenShape('device', token)).toBe(true);
    expect(isTokenShape('agent', token)).toBe(false);
  });

  it('produces agent tokens of the documented shape', () => {
    const token = generateToken('agent');
    expect(token).toMatch(/^nett_pat_[0-9A-Za-z]{40}$/u);
    expect(isTokenShape('agent', token)).toBe(true);
    expect(isTokenShape('device', token)).toBe(false);
  });

  it('never repeats across many draws', () => {
    const seen = new Set(Array.from({ length: 2000 }, () => generateToken('device')));
    expect(seen.size).toBe(2000);
  });

  it('uses every base62 character with no gross bias', () => {
    const sample = randomBase62(62 * 400);
    expect(sample).toMatch(/^[0-9A-Za-z]+$/u);
    // Expected 400 each; a modulo-biased draw (256 % 62 = 8 extra) would skew the first 8 chars.
    for (const ch of BASE62) {
      const count = sample.split(ch).length - 1;
      expect(count).toBeGreaterThan(250);
      expect(count).toBeLessThan(560);
    }
  });

  it('rejects invalid lengths', () => {
    expect(() => randomBase62(0)).toThrow(RangeError);
    expect(() => randomBase62(-1)).toThrow(RangeError);
    expect(() => randomBase62(1.5)).toThrow(RangeError);
  });

  it('keeps 12 characters for display', () => {
    expect(displayPrefix('nett_dev_abcdefghijklmnopqrstuvwxyz012345')).toBe('nett_dev_abc');
  });

  it('rejects near-miss shapes', () => {
    const good = generateToken('agent');
    for (const bad of [
      `${good}x`,
      good.slice(0, -1),
      good.replace('nett_pat_', 'NETT_PAT_'),
      `${good.slice(0, -1)}-`,
      ` ${good}`,
      `${good}\n`,
      '',
    ]) {
      expect(isTokenShape('agent', bad)).toBe(false);
    }
  });
});

describe('sha256Hex', () => {
  it('matches the known vector', async () => {
    await expect(sha256Hex('abc')).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('is 64 lowercase hex chars for any input', async () => {
    await assert(
      asyncProperty(string(), async (s) => {
        await expect(sha256Hex(s)).resolves.toMatch(/^[0-9a-f]{64}$/u);
      }),
      { numRuns: 50 },
    );
  });
});

describe('bearerToken', () => {
  it('extracts the credential', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer abc')).toBe('abc');
    expect(bearerToken('BEARER  abc ')).toBe('abc');
  });

  it('rejects anything else', () => {
    for (const h of [
      null,
      undefined,
      '',
      'Bearer',
      'Bearer ',
      'Basic abc',
      'Bearer a b',
      'Bearerabc',
      'Token abc',
    ]) {
      expect(bearerToken(h)).toBeNull();
    }
  });
});

describe('timingSafeEqualText', () => {
  it('compares by value', async () => {
    await expect(timingSafeEqualText('secret-value', 'secret-value')).resolves.toBe(true);
    await expect(timingSafeEqualText('secret-value', 'secret-valuf')).resolves.toBe(false);
    await expect(timingSafeEqualText('secret-value', 'secret-value-longer')).resolves.toBe(false);
    await expect(timingSafeEqualText('', '')).resolves.toBe(true);
  });

  it('agrees with === for arbitrary strings', async () => {
    await assert(
      asyncProperty(string(), string(), async (a, b) => {
        await expect(timingSafeEqualText(a, b)).resolves.toBe(a === b);
      }),
      { numRuns: 100 },
    );
  });
});
