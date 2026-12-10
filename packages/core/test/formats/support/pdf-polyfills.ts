/**
 * What a first PDF read may add to the runtime (docs/learned-formats.md §7.1), read from the pinned
 * PDF.js in `unpdf` 2.2.3: its own globals, on every runtime, and the standard built-ins (and a
 * DOMMatrix) it defines only where the runtime lacks them, each guarded by `=== undefined`. Which of
 * those a runtime lacks depends on its version, so the test expects exactly the ones that were
 * missing before the read. An upgrade that adds more fails the test and is seen in review.
 */

/** Where the measurement looks. */
export const WATCHED = [
  'globalThis',
  'Object',
  'Promise',
  'Array.prototype',
  'Uint8Array',
  'Uint8Array.prototype',
  'ArrayBuffer.prototype',
  'Map.prototype',
  'WeakMap.prototype',
  'Math',
  'String.prototype',
] as const;

export type Watched = (typeof WATCHED)[number];

/** PDF.js's own globals, added on every runtime. */
export const PDFJS_GLOBALS: readonly string[] = ['_pdfjsTestingUtils', 'pdfjsLib', 'pdfjsWorker'];

/** What PDF.js defines only where it is missing. */
export const POLYFILLED: Readonly<Partial<Record<Watched, readonly string[]>>> = {
  globalThis: ['DOMMatrix', 'FinalizationRegistry'],
  Promise: ['try', 'withResolvers'],
  'Map.prototype': ['getOrInsert', 'getOrInsertComputed'],
  'WeakMap.prototype': ['getOrInsertComputed'],
};

/** What the fresh process reports, per watched object. */
export interface Measured {
  /** Names it didn't have before the read. */
  added: Record<string, string[]>;
  /** Names it had whose value, getter or setter the read changed. */
  replaced: Record<string, string[]>;
  /** Of the polyfilled names, the ones it lacked before the read. */
  missingBefore: Record<string, string[]>;
}
