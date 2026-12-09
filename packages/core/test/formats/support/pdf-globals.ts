/**
 * Run in a fresh process by pdf-globals.test.ts: the globals and built-in members a first PDF
 * read adds (docs/learned-formats.md §7.1), printed as JSON.
 */
// oxlint-disable node/no-top-level-await -- a script run on its own in a fresh process, never required
import { readPdfTable } from '../../../src/formats/pdf.ts';
import { writePdf } from './pdf-writer.ts';

const watched: [string, object][] = [
  ['globalThis', globalThis],
  ['Object', Object],
  ['Promise', Promise],
  ['Array.prototype', Array.prototype],
  ['Uint8Array', Uint8Array],
  ['Uint8Array.prototype', Uint8Array.prototype],
  ['ArrayBuffer.prototype', ArrayBuffer.prototype],
  ['Map.prototype', Map.prototype],
  ['Math', Math],
  ['String.prototype', String.prototype],
];

const before = watched.map(([, o]) => new Set(Object.getOwnPropertyNames(o)));
await readPdfTable(writePdf({ pages: [{ texts: [{ text: 'x', x: 10, y: 10 }] }] }));
const added = Object.fromEntries(
  watched.map(([name, o], i) => [
    name,
    Object.getOwnPropertyNames(o)
      .filter((k) => before[i]?.has(k) !== true)
      .toSorted(),
  ]),
);
process.stdout.write(JSON.stringify(added));
