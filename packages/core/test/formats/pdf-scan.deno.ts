/* oxlint-disable vitest/no-import-node-test -- run by `deno test` (bun run test:deno), which runs node:test suites */
/**
 * The byte scan in Deno (docs/learned-formats.md §7.1): the same cases as pdf-scan.test.ts, and what
 * it keeps of a long dictionary. pdf-scan-memory.deno.ts runs the long ones under a heap cap.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- Deno runs node:test suites; no Deno-only API
import assert from 'node:assert/strict';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { test } from 'node:test';
import { keptOf, scanPictures } from '../../src/formats/pdf-scan.ts';
import {
  bytes,
  LONG_DICTIONARIES,
  readLongName,
  readWithThrowingScan,
  readWorkerKiller,
  SCAN_CASES,
  SHAPE_SIZE,
} from './support/pdf-scan-cases.ts';

// oxlint-disable-next-line typescript/no-floating-promises -- node:test tracks the test it returns
test('the byte scan in Deno gives the same answers', async () => {
  for (const [name, text, expected] of SCAN_CASES) assert.equal(scanPictures(bytes(text)), expected, name);
  for (const [name, build, kept] of LONG_DICTIONARIES) {
    const retained = Object.fromEntries(
      [...keptOf(build(SHAPE_SIZE))].map(([key, tokens]) => [key, tokens.length]),
    );
    assert.deepEqual(retained, kept, name);
  }
  assert.deepEqual(await readWorkerKiller(), { failure: 'picture', loaded: false });
  assert.equal(await readLongName(), 'unreadable');
  assert.equal(await readWithThrowingScan(), 'unreadable');
});
