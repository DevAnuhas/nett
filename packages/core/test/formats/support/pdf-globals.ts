/**
 * Run in a fresh process by pdf-globals.test.ts: what a first PDF read adds to the runtime and
 * whether it replaced anything there (docs/learned-formats.md §7.1), printed as JSON (Measured).
 */
// oxlint-disable node/no-top-level-await -- a script run on its own in a fresh process, never required
import { readPdfTable } from '../../../src/formats/pdf.ts';
import { POLYFILLED, WATCHED } from './pdf-polyfills.ts';
import type { Measured, Watched } from './pdf-polyfills.ts';
import { writePdf } from './pdf-writer.ts';

const OBJECTS: Readonly<Record<Watched, object>> = {
  globalThis,
  Object,
  Promise,
  'Array.prototype': Array.prototype,
  Uint8Array,
  'Uint8Array.prototype': Uint8Array.prototype,
  'ArrayBuffer.prototype': ArrayBuffer.prototype,
  'Map.prototype': Map.prototype,
  'WeakMap.prototype': WeakMap.prototype,
  Math,
  'String.prototype': String.prototype,
};

type Snapshot = Map<string, PropertyDescriptor>;

function snapshot(o: object): Snapshot {
  return new Map(
    Object.getOwnPropertyNames(o).flatMap((k) => {
      const d = Object.getOwnPropertyDescriptor(o, k);
      return d === undefined ? [] : [[k, d] as const];
    }),
  );
}

const PARTS = ['value', 'get', 'set'] as const;

/** The same value, getter and setter: a polyfill may add, never replace. */
function same(a: PropertyDescriptor, b: PropertyDescriptor): boolean {
  return PARTS.every((part) => Object.is(Reflect.get(a, part), Reflect.get(b, part)));
}

const before = new Map(WATCHED.map((w) => [w, snapshot(OBJECTS[w])] as const));
await readPdfTable(writePdf({ pages: [{ texts: [{ text: 'x', x: 10, y: 10 }] }] }));

const measured: Measured = { added: {}, replaced: {}, missingBefore: {} };
for (const w of WATCHED) {
  const was = before.get(w) ?? new Map<string, PropertyDescriptor>();
  const now = snapshot(OBJECTS[w]);
  measured.added[w] = [...now.keys()].filter((k) => !was.has(k)).toSorted();
  measured.replaced[w] = [...now.entries()]
    .filter(([k, d]) => {
      const old = was.get(k);
      return old !== undefined && !same(old, d);
    })
    .map(([k]) => k)
    .toSorted();
  measured.missingBefore[w] = (POLYFILLED[w] ?? []).filter((k) => !was.has(k)).toSorted();
}
process.stdout.write(JSON.stringify(measured));
