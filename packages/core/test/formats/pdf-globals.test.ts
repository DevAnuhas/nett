/**
 * What a first PDF read adds to the runtime (docs/learned-formats.md §7.1): PDF.js's own globals
 * and a DOMMatrix where the runtime has none, and no member of the built-ins it might patch.
 * Measured in a fresh process, so an upgrade that adds more fails here and is seen in review.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the measurement in a fresh Node process
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/** The names the fresh process reports as added, by where they were added. */
function measure(): Map<string, unknown[]> {
  const script = new URL('support/pdf-globals.ts', import.meta.url).pathname;
  // oxlint-disable-next-line node/no-sync -- one short child process; its output is the point
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`the measurement failed: ${result.stderr}`);
  const parsed: unknown = JSON.parse(result.stdout);
  const entries = Object.entries(typeof parsed === 'object' && parsed !== null ? parsed : {});
  return new Map(entries.map(([key, value]: [string, unknown]) => [key, Array.isArray(value) ? value : []]));
}

describe('a first PDF read', () => {
  it('adds only PDF.js’s globals, and DOMMatrix where it is missing', () => {
    const added = measure();
    const globals = added.get('globalThis');
    added.delete('globalThis');
    expect(globals?.filter((g) => g !== 'DOMMatrix')).toStrictEqual([
      '_pdfjsTestingUtils',
      'pdfjsLib',
      'pdfjsWorker',
    ]);
    expect([...added.values()].flat()).toStrictEqual([]);
  });
});
