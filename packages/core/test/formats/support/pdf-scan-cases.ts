/**
 * The byte scan's cases (docs/learned-formats.md §7.1), shared by pdf-scan.test.ts (vitest) and
 * pdf-scan.deno.ts (`deno test`), so both runtimes give the same answers: sizes, the whole file's
 * pixel budget, tokens too long to build as one string, and dictionaries too long to keep.
 * Synthetic bytes only.
 */
import { readPdfTable } from '../../../src/formats/pdf.ts';
import { scanPictures } from '../../../src/formats/pdf-scan.ts';
import type { PdfJs } from '../../../src/formats/pdf.ts';
import { writePdf } from './pdf-writer.ts';

export const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.codePointAt(0) ?? 0);

/** A picture's dictionary with its declared size, as an image XObject. */
const picture = (n: number, w: number, h: number): string =>
  `${n} 0 obj << /Type /XObject /Subtype /Image /Width ${w} /Height ${h} >> stream\nxx\nendstream endobj\n`;

const pictures = (count: number, w: number, h: number): string =>
  Array.from({ length: count }, (_, i) => picture(i + 1, w, h)).join('');

/** A run of `size` regular characters, as a name or a keyword. */
const long = (size: number): string => 'a'.repeat(size);

export const SCAN_CASES: readonly [name: string, text: string, expected: string][] = [
  ['a small picture', picture(1, 2, 3), 'ok'],
  ['abbreviated sizes', '<< /Subtype /Image /W 2 /H 3 >>', 'ok'],
  ['no pictures at all', '<< /Type /Page /MediaBox [0 0 595 842] >>', 'ok'],
  ['over 16 megapixels', '<< /Subtype /Image /Width 4001 /Height 4000 >>', 'too_large'],
  ['at 16 megapixels exactly', '<< /Subtype /Image /Width 4000 /Height 4000 >>', 'ok'],
  ['a width left out', '<< /Subtype /Image /Height 3 >>', 'no_size'],
  ['a width of 0', '<< /Subtype /Image /Width 0 /Height 3 >>', 'no_size'],
  ['a negative height', '<< /Subtype /Image /Width 2 /Height -3 >>', 'no_size'],
  ['a size by reference', '<< /Subtype /Image /Width 12 0 R /Height 3 >>', 'no_size'],
  ['a size given twice', '<< /Subtype /Image /Width 2 /Width 3 /Height 3 >>', 'no_size'],
  ['a name with a # escape', '<< /Subtype /Im#61ge /Width 5000 /Height 5000 >>', 'too_large'],
  [
    'nested dictionaries',
    '<< /Subtype /Image /DecodeParms << /K -1 >> /Width 5000 /Height 5000 >>',
    'too_large',
  ],
  // The whole file's budget, 40 megapixels: a statement with a logo on each of 25 pages is about 3.
  ['25 logos of 600 by 200', pictures(25, 600, 200), 'ok'],
  ['four pictures of 10 megapixels, 40 in all', pictures(4, 4000, 2500), 'ok'],
  [
    'three of 10 megapixels and one a pixel row more',
    `${pictures(3, 4000, 2500)}${picture(4, 4000, 2501)}`,
    'too_many_pixels',
  ],
  ['25 pictures of 16 megapixels', pictures(25, 4000, 4000), 'too_many_pixels'],
  // A stream keyword must follow its dictionary: junk ones would hide the objects after them.
  ['a bare stream keyword before the objects', `stream\n${pictures(25, 4000, 4000)}`, 'unexpected_stream'],
  [
    'junk stream keywords between the objects',
    `${picture(1, 2, 3)}stream\n${picture(2, 4000, 4000)}`,
    'unexpected_stream',
  ],
  ['a stream after its dictionary and a comment', '<< /Length 2 >> % a note\nstream\nxx\nendstream', 'ok'],
  // A picture inside an object stream is in compressed data the scan never reads: not counted. The
  // budget is advisory; maxImageSize and the PDF function are the backstop for it.
  [
    'a picture inside an object stream, not counted',
    '1 0 obj << /Type /ObjStm /N 1 /First 4 /Length 60 >> stream\n5 0 << /Subtype /Image /Width 8000 /Height 8000 >>\nendstream endobj',
    'ok',
  ],
  // A `>>` that closes nothing, or an empty dictionary, makes a junk `stream` look like one after
  // its dictionary: it hides what follows, up to the next `endstream`, from the scan, while PDF.js
  // still reads those objects by offset. Not counted, like the object stream above: a sequential
  // scan can't be made sound against a file desynchronised on purpose, so every verdict is advisory.
  [
    '>>stream before each of 25 pictures of 16 megapixels, not counted',
    Array.from({ length: 25 }, (_, i) => `>>stream\n${picture(i + 1, 4000, 4000)}`).join(''),
    'ok',
  ],
  ['<<>>stream before an 81-megapixel picture, not seen', `<<>>stream\n${picture(1, 9000, 9000)}`, 'ok'],
  [
    '>>stream before a picture with no width, not seen',
    '>>stream\n1 0 obj << /Subtype /Image /Height 3 >> stream\nxx\nendstream endobj\n',
    'ok',
  ],
  // Nesting is held to 32 dictionaries: a million `<<` would otherwise grow a dictionary each.
  ['32 dictionaries inside each other', `${'<< /K '.repeat(32)}1${' >>'.repeat(32)}`, 'ok'],
  ['33 dictionaries inside each other', `${'<< /K '.repeat(33)}1${' >>'.repeat(33)}`, 'too_deep'],
  ['a million dictionaries opened', '<<'.repeat(1_000_000), 'too_deep'],
  // Tokens far past what a spread of their bytes into one call can take.
  ['a 200 KB name outside any stream', `<< /${long(200_000)} 1 >>`, 'ok'],
  ['a 1 MB keyword outside any stream', `${long(1_000_000)}\n<< /Subtype /Image /Width 2 /Height 3 >>`, 'ok'],
  [
    'a 200 KB name before an over-size picture',
    `/${long(200_000)} << /Subtype /Image /Width 5000 /Height 5000 >>`,
    'too_large',
  ],
];

/**
 * Long enough that keeping all a dictionary holds stopped a 256 MB worker (measured in Deno 2.9:
 * about 235–283 MB more at 5.25 MB, 381–453 MB at 10 MiB).
 */
export const LONG_SIZES = [5_250_000, 10 * 1024 * 1024] as const;

/**
 * The size the kept structure is checked at, under vitest and `deno test`: what is kept doesn't
 * depend on the size, and 1 MB already holds hundreds of thousands of tokens. The long sizes run
 * in Deno under a heap cap (pdf-scan-memory.deno.ts).
 */
export const SHAPE_SIZE = 1_000_000;

const SPACE = 32;

/**
 * `<< `, then `entry(0)`, `entry(1)` … each followed by a space while they fit in `size` bytes,
 * then `>>`. Written byte by byte into one array: no string of that size is ever built.
 */
function longDictionary(size: number, entry: (i: number) => string): Uint8Array {
  const out = new Uint8Array(size).fill(SPACE);
  out.set(bytes('<<'), 0);
  let at = 3;
  for (let i = 0; ; i += 1) {
    const text = entry(i);
    if (at + text.length + 3 > size) break;
    for (let k = 0; k < text.length; k += 1) out[at + k] = text.codePointAt(k) ?? 0;
    at += text.length + 1;
  }
  out.set(bytes('>>'), size - 2);
  return out;
}

/**
 * One dictionary holding millions of tokens: its name, how to build it at a size, what the scan may
 * keep of it (each key it keeps, with how many tokens of the value), and its verdict.
 */
export const LONG_DICTIONARIES: readonly [
  name: string,
  build: (size: number) => Uint8Array,
  kept: Readonly<Record<string, number>>,
  verdict: string,
][] = [
  [
    'one key with millions of numbers',
    (size) => longDictionary(size, (i) => (i === 0 ? '/K' : '1')),
    {},
    'ok',
  ],
  ['millions of keys', (size) => longDictionary(size, (i) => `/k${i} 1`), {}, 'ok'],
  [
    'a picture whose width has millions of numbers',
    (size) => longDictionary(size, (i) => (i === 0 ? '/Subtype /Image /Height 2 /Width' : '1')),
    { Subtype: 1, Height: 1, Width: 2 },
    'no_size',
  ],
];

/**
 * Words and whether each reads as a PDF number: digits with an optional sign and one optional
 * decimal point. The old, ambiguous shape gave the same answers in O(n²) time.
 */
export const NUMBER_WORDS: readonly [word: string, number: boolean][] = [
  ['2', true],
  ['0012', true],
  ['-3', true],
  ['+4', true],
  ['1.', true],
  ['.5', true],
  ['-.5', true],
  ['12.50', true],
  ['', false],
  ['.', false],
  ['+', false],
  ['-.', false],
  ['1.2.3', false],
  ['1..2', false],
  ['--1', false],
  ['1e5', false],
  ['1x', false],
  ['x1', false],
  ['R', false],
  [`${'1'.repeat(1023)}x`, false],
];

/** How long scanning `file` takes at its fastest of five, in milliseconds. */
function fastestScan(file: Uint8Array): number {
  return Math.min(
    ...Array.from({ length: 5 }, () => {
      const start = performance.now();
      scanPictures(file);
      return performance.now() - start;
    }),
  );
}

/**
 * How much slower 256 KiB of 1,024-byte words that fail as numbers at their last byte (`1…1x`)
 * scan than as many that pass (`1…1`): a ratio, so the machine's load cancels out. A pattern that
 * backtracks over the digits took hundreds of times longer (5 s for 10 MiB in Deno); one that
 * reads each word once is about even.
 */
export function failingNumberCost(): number {
  const failing = bytes(`${'1'.repeat(1023)}x `.repeat(256));
  const passing = bytes(`${'1'.repeat(1024)} `.repeat(256));
  return fastestScan(failing) / Math.max(fastestScan(passing), 1);
}

/** The worker-killer measured in Deno: a different 16-megapixel picture declared on each of 25 pages. */
export function workerKiller(): Uint8Array {
  return writePdf({
    pages: Array.from({ length: 25 }, () => ({
      texts: [{ text: 'x', x: 10, y: 10 }],
      pictures: [{ x: 0, y: 0, width: 10, height: 10, declaredWidth: 4000, declaredHeight: 4000 }],
    })),
  });
}

/** Reads the worker-killer with a PDF.js that records whether it was loaded at all. */
export async function readWorkerKiller(): Promise<{ failure: string | null; loaded: boolean }> {
  let loaded = false;
  const read = await readPdfTable(workerKiller(), {
    pdfjs: async (): Promise<PdfJs> => {
      loaded = true;
      throw new Error('PDF.js must not be loaded for a file over the pixel budget');
    },
  });
  return { failure: read.ok ? null : read.failure, loaded };
}

/** Reads a file with a scan that throws, as the old one did on a long token: the read still answers. */
export async function readWithThrowingScan(): Promise<string> {
  const read = await readPdfTable(bytes('%PDF-1.7\n'), {
    scan: () => {
      throw new RangeError('Maximum call stack size exceeded');
    },
  });
  return read.ok ? 'ok' : read.failure;
}

/** Reads a file whose only problem is a 200 KB name: the read answers, it doesn't throw. */
export async function readLongName(): Promise<string> {
  const text = `%PDF-1.7\n1 0 obj << /${long(200_000)} 1 >> endobj\n`;
  const read = await readPdfTable(bytes(text));
  return read.ok ? 'ok' : read.failure;
}
