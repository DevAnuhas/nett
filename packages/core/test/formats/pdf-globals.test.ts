/**
 * What a first PDF read adds to the runtime (docs/learned-formats.md §7.1): PDF.js's own globals,
 * and of the standard built-ins (and DOMMatrix) it polyfills, exactly the ones this runtime lacked.
 * It never replaces anything the runtime has. Measured in a fresh process, so it holds on any
 * runtime version, and an upgrade that adds more fails here and is seen in review.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the measurement in a fresh Node process
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { PDFJS_GLOBALS, WATCHED } from './support/pdf-polyfills.ts';
import type { Measured } from './support/pdf-polyfills.ts';

function measure(): Measured {
  const script = new URL('support/pdf-globals.ts', import.meta.url).pathname;
  // oxlint-disable-next-line node/no-sync -- one short child process; its output is the point
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`the measurement failed: ${result.stderr}`);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the script prints exactly a Measured
  return JSON.parse(result.stdout) as Measured;
}

/** What each watched object should gain: PDF.js's globals, and the polyfills it lacked. */
function expected(missingBefore: Measured['missingBefore']): Record<string, string[]> {
  return Object.fromEntries(
    WATCHED.map((w) => [
      w,
      [...(w === 'globalThis' ? PDFJS_GLOBALS : []), ...(missingBefore[w] ?? [])].toSorted(),
    ]),
  );
}

describe('a first PDF read', () => {
  it('adds PDF.js’s globals and only the polyfills this runtime was missing, replacing nothing', () => {
    const { added, replaced, missingBefore } = measure();
    expect(Object.values(replaced).flat()).toStrictEqual([]);
    expect(added).toStrictEqual(expected(missingBefore));
  });
});
