import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';
import { LINK_PAGES } from './link-pages.ts';

/** The Referrer-Policy each matching rule sets, in the order Next applies them (the last wins). */
async function referrerRules(): Promise<{ source: string; value: string }[]> {
  const rules = (await nextConfig.headers?.()) ?? [];
  return rules.flatMap((rule) =>
    rule.headers
      .filter((header) => header.key === 'Referrer-Policy')
      .map((header) => ({ source: rule.source, value: header.value })),
  );
}

describe('email link landings', () => {
  it('send a Referer to this site only, overriding the site-wide policy (the later rule wins)', async () => {
    await expect(referrerRules()).resolves.toStrictEqual([
      { source: '/(.*)', value: 'strict-origin-when-cross-origin' },
      ...LINK_PAGES.map((source) => ({ source, value: 'same-origin' })),
    ]);
  });
});
