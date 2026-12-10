/* oxlint-disable vitest/no-import-node-test -- run by `deno test` (bun run test:deno), which runs node:test suites */
/**
 * The PDF reader in Deno (docs/learned-formats.md §7.1, §10): it gives exactly the golden sheets
 * pdf-golden.test.ts holds Node to.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- Deno runs node:test suites; no Deno-only API
import assert from 'node:assert/strict';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { test } from 'node:test';
import golden from './golden/pdf-sheets.json' with { type: 'json' };
import { goldenSheets } from './support/pdf-golden-cases.ts';

// oxlint-disable-next-line typescript/no-floating-promises -- node:test tracks the test it returns
test('the PDF reader in Deno gives the golden sheets', async () => {
  assert.deepStrictEqual(JSON.parse(await goldenSheets()), golden);
});
