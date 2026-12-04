// oxlint-disable-next-line import/no-nodejs-modules -- the served file is read from public/; tests run in Node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { config } from '../../proxy';
import { isPublicPath } from '../auth/paths';
import { APP_SITE_ASSOCIATION_HEADERS, APP_SITE_ASSOCIATION_PATH } from './app-site-association';

const APP_ID = 'FMS4W53T57.com.arnoandco.nett';

/** The proxy's path filter as a RegExp (Next applies the matcher to the whole path). */
function proxied(path: string): boolean {
  return config.matcher.some((m) => new RegExp(`^${m}$`, 'u').test(path));
}

describe('the Apple app site association', () => {
  it('is exactly the contract: /auth/app/* and /auth/confirm links, and this domain’s passkeys', async () => {
    const file = await readFile(
      new URL(`../../../public${APP_SITE_ASSOCIATION_PATH}`, import.meta.url),
      'utf8',
    );
    expect(JSON.parse(file)).toStrictEqual({
      applinks: {
        details: [
          {
            appIDs: [APP_ID],
            components: [
              { '/': '/auth/app/*', comment: 'email sign-in for the iPhone app' },
              {
                '/': '/auth/confirm',
                '?': { token_hash: '?*', via: 'app' },
                comment:
                  'auth email links the app asked for (via=app, D-103); the app verifies the token hash',
              },
            ],
          },
        ],
      },
      webcredentials: { apps: [APP_ID] },
    });
  });

  it('names no host, so the one build serves it right on both production domains', async () => {
    const file = await readFile(
      new URL(`../../../public${APP_SITE_ASSOCIATION_PATH}`, import.meta.url),
      'utf8',
    );
    expect(file).not.toMatch(/https?:|nettledger|nett-ledger|vercel|localhost/u);
  });

  it('is served as JSON (the file has no extension)', () => {
    expect(APP_SITE_ASSOCIATION_HEADERS).toStrictEqual([{ key: 'Content-Type', value: 'application/json' }]);
  });

  it('is fetched by Apple without a session: the proxy skips /.well-known/ and still guards pages', () => {
    expect(
      [APP_SITE_ASSOCIATION_PATH, '/.well-known/other', '/settings', '/auth/app/confirm', '/well-known'].map(
        (p) => proxied(p),
      ),
    ).toStrictEqual([false, false, true, true, true]);
    expect(isPublicPath(APP_SITE_ASSOCIATION_PATH)).toBe(true);
  });
});
