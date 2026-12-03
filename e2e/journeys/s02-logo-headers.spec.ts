/**
 * S02: bank and wallet logos are public static files that stay inert when opened on their own:
 * a lock-down CSP (no scripts, requests or frames; a sandbox) and no type sniffing (D-050).
 * <img> rendering is unaffected; the picker's tiles are checked by the component tests.
 */
import { expect, test } from '@playwright/test';
import { INSTITUTION_FILE_HEADERS, logoSrc } from '../../apps/web/src/lib/institutions/files.ts';

const EXPECTED = Object.fromEntries(INSTITUTION_FILE_HEADERS.map((h) => [h.key.toLowerCase(), h.value]));

for (const [file, type] of [
  ['combank.svg', 'image/svg+xml'],
  ['boc.png', 'image/png'],
] as const) {
  test(`S02 ${file} is served locked down`, async ({ request }) => {
    const res = await request.get(logoSrc(file), { maxRedirects: 0 });
    const headers = res.headers();
    expect({
      status: res.status(),
      type: headers['content-type'],
      csp: headers['content-security-policy'],
      nosniff: headers['x-content-type-options'],
    }).toStrictEqual({
      status: 200,
      type,
      csp: EXPECTED['content-security-policy'],
      nosniff: EXPECTED['x-content-type-options'],
    });
  });
}
