// oxlint-disable-next-line import/no-nodejs-modules -- the served file is read from public/; tests run in Node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { config } from '../../proxy';
import { CANONICAL_ORIGIN, LEGACY_ORIGIN, PASSKEY_RP_ID } from '../domains';
import {
  RELATED_ORIGINS_FILE,
  WEBAUTHN_WELL_KNOWN_HEADERS,
  WEBAUTHN_WELL_KNOWN_PATH,
} from './related-origins';

/** The proxy's path filter as a RegExp (Next applies the matcher to the whole path). */
function proxied(path: string): boolean {
  return config.matcher.some((m) => new RegExp(`^${m}$`, 'u').test(path));
}

describe('/.well-known/webauthn (Related Origin Requests, D-104)', () => {
  it('lists both production origins, as JSON a browser accepts', async () => {
    const file = await readFile(
      new URL(`../../../public${WEBAUTHN_WELL_KNOWN_PATH}`, import.meta.url),
      'utf8',
    );
    expect(JSON.parse(file)).toStrictEqual(RELATED_ORIGINS_FILE);
    expect(RELATED_ORIGINS_FILE).toStrictEqual({
      origins: ['https://nettledger.com', 'https://nett-ledger.vercel.app'],
    });
  });

  it('keeps the RP ID on the legacy host, and the new domain outside it (so it needs this file)', () => {
    expect(new URL(LEGACY_ORIGIN).hostname).toBe(PASSKEY_RP_ID);
    expect(new URL(CANONICAL_ORIGIN).hostname.endsWith(PASSKEY_RP_ID)).toBe(false);
  });

  it('stays within the five registrable-domain labels a browser reads', () => {
    expect(RELATED_ORIGINS_FILE.origins.length).toBeLessThanOrEqual(5);
  });

  it('is served as JSON, signed out', () => {
    expect(WEBAUTHN_WELL_KNOWN_HEADERS).toStrictEqual([{ key: 'Content-Type', value: 'application/json' }]);
    expect(proxied(WEBAUTHN_WELL_KNOWN_PATH)).toBe(false);
  });
});
