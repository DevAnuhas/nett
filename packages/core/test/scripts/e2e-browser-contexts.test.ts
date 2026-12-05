/**
 * Every browser a journey opens beyond its own `page` comes from the `otherBrowser` fixture, which
 * closes it when the test ends, passed or failed (D-116). A context opened with `newContext()` and
 * left open stays in the worker's browser for every later test, and the mobile (WebKit) worker
 * slowed until J15 ran out of time three gates in a row.
 */
import { describe, expect, it } from 'vitest';
import { CONTEXT_OWNER, contextsOpenedOutsideOwner } from '../../../../scripts/ci/e2e-contexts.ts';
import { e2eSources } from '../../../../scripts/ci/e2e-settings.ts';

describe('browser contexts in the journeys', () => {
  it('are opened only by the fixture that closes them', async () => {
    const sources = await e2eSources();
    expect(sources.map((s) => s.path)).toContain('e2e/journeys/j08-isolation.spec.ts');
    expect(contextsOpenedOutsideOwner(sources)).toStrictEqual([]);
  });

  it('has the fixture open them (the check is not vacuous)', async () => {
    const sources = await e2eSources();
    const owner = sources.find((s) => s.path === CONTEXT_OWNER);
    expect(owner?.text).toMatch(/\.newContext\(/u);
  });

  it('names each opening outside the fixture by file and line', () => {
    const journey = [
      "test('x', async ({ browser }) => {",
      '  const a = await (await browser.newContext()).newPage();',
      '  const copied = await browser.newContext({ baseURL });',
      '  const tab = await page.context().newPage();',
      '});',
    ].join('\n');
    expect(
      contextsOpenedOutsideOwner([
        { path: 'e2e/journeys/j99.spec.ts', text: journey },
        { path: 'e2e/support/api.ts', text: 'const api = await request.newContext();' },
        { path: CONTEXT_OWNER, text: 'const context = await browser.newContext();' },
      ]),
    ).toStrictEqual(['e2e/journeys/j99.spec.ts:2', 'e2e/journeys/j99.spec.ts:3', 'e2e/support/api.ts:1']);
  });

  it('finds nothing in a journey that only uses its page and the fixture', () => {
    const journey = [
      "test('x', async ({ page, otherBrowser }) => {",
      '  const elsewhere = await otherBrowser();',
      '  const tab = await page.context().newPage();',
      '});',
    ].join('\n');
    expect(contextsOpenedOutsideOwner([{ path: 'e2e/journeys/j99.spec.ts', text: journey }])).toStrictEqual(
      [],
    );
  });
});
