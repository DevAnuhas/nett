/**
 * S01: the signed iPhone Shortcut is public (no session, no redirect), downloads as
 * nett.shortcut, is binary, is cached as immutable, and is a signed Shortcuts file (AEA1).
 */
import { expect, test } from '@playwright/test';
import { SHORTCUT_FILE_PATH } from '../../apps/web/src/lib/shortcut/file.ts';

test('S01 the signed Shortcut downloads without a session', async ({ request }) => {
  const res = await request.get(SHORTCUT_FILE_PATH, { maxRedirects: 0 });
  const headers = res.headers();
  expect({
    status: res.status(),
    type: headers['content-type'],
    disposition: headers['content-disposition'],
    cache: headers['cache-control'],
  }).toStrictEqual({
    status: 200,
    type: 'application/octet-stream',
    disposition: 'attachment; filename="nett.shortcut"',
    cache: 'public, max-age=31536000, immutable',
  });
  const body = await res.body();
  expect(body.subarray(0, 4).toString('latin1')).toBe('AEA1');
});
