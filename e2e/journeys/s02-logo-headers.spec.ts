/**
 * S02: bank and wallet logos are public static files that stay inert when opened on their own:
 * a lock-down CSP (no scripts, requests or frames; a sandbox) and no type sniffing (D-050).
 * <img> rendering is unaffected; the picker's tiles are checked by the component tests.
 */
import { expect, test } from '@playwright/test';
import { INSTITUTIONS } from '../../packages/core/src/institutions.ts';
import { INSTITUTION_FILE_HEADERS, logoSrc } from '../../apps/web/src/lib/institutions/files.ts';

const EXPECTED = Object.fromEntries(INSTITUTION_FILE_HEADERS.map((h) => [h.key.toLowerCase(), h.value]));

/**
 * A logo the catalog ships with this extension, so the journey follows the catalog when logos
 * change (D-130). The SVG case is the one that proves the lock-down CSP on a file that can hold
 * script, so the journey fails when no SVG ships rather than quietly testing less.
 */
function shippedLogo(extension: '.svg' | '.png'): string {
  const logo = INSTITUTIONS.find((i) => i.logo?.endsWith(extension) === true)?.logo ?? null;
  if (logo === null) {
    throw new Error(`S02 needs a shipped ${extension} logo; none ships`);
  }
  return logo;
}

for (const [file, type] of [
  [shippedLogo('.svg'), 'image/svg+xml'],
  [shippedLogo('.png'), 'image/png'],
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
