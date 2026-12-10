/* oxlint-disable vitest/no-import-node-test -- run by `deno test` (bun run test:deno), which runs node:test suites */
/**
 * The switch-off proofs of learn-off.test.ts in Deno, the app API's runtime (docs/learned-formats.md
 * §10): the same cases, for a CSV, an XLSX and a PDF.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- Deno runs node:test suites; no Deno-only API
import assert from 'node:assert/strict';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { test } from 'node:test';
import {
  learnWithLearningOff,
  lockedPdfWithLearningOff,
  mentionsOfPassword,
  OFF_FILES,
  offerWithLearningOff,
} from './support/off-cases.ts';

import type { OffFile } from './support/off-cases.ts';

async function refusesFirst(file: OffFile): Promise<void> {
  const learned = await learnWithLearningOff(file);
  assert.equal(learned.error?.code, 'ai_unavailable', file.name);
  assert.equal(learned.error?.reason, 'off', file.name);
  assert.deepEqual([learned.calls, learned.built, learned.touched], [[], 0, ['begin']], file.name);
  const { offer, watched } = await offerWithLearningOff(file);
  assert.equal(offer, null, file.name);
  assert.deepEqual([watched.touched, watched.calls, watched.error], [[], [], null], file.name);
}

// oxlint-disable-next-line typescript/no-floating-promises -- node:test tracks the test it returns
test('with learning off, in Deno: nothing read, built or sent, and no password anywhere', async () => {
  for (const file of OFF_FILES) {
    // oxlint-disable-next-line no-await-in-loop -- each case records the console, so they run one at a time
    await refusesFirst(file);
  }
  const { watched, opened } = await lockedPdfWithLearningOff();
  assert.equal(opened, 1);
  assert.equal(watched.error?.code, 'ai_unavailable');
  assert.deepEqual([watched.calls, watched.built, watched.touched], [[], 0, ['begin']]);
  assert.equal(mentionsOfPassword(watched), 0);
});
