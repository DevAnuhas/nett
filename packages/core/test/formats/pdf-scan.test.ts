/**
 * The byte scan of a PDF's declared pictures (docs/learned-formats.md §7.1): sizes must be two
 * positive numbers within the limit, the whole file's pictures within its budget, names are read
 * with their # escapes, strings and stream data are never mistaken for dictionaries, and a token
 * of any length is read without throwing. The same cases run under `deno test` (pdf-scan.deno.ts).
 */
import { describe, expect, it } from 'vitest';
import { isNumberWord, keptOf, scanPictures } from '../../src/formats/pdf-scan.ts';
import {
  bytes,
  failingNumberCost,
  LONG_DICTIONARIES,
  NUMBER_WORDS,
  readLongName,
  readWithThrowingScan,
  readWorkerKiller,
  SCAN_CASES,
  SHAPE_SIZE,
} from './support/pdf-scan-cases.ts';

describe('scanPictures', () => {
  it.each(SCAN_CASES)('%s', (_, text, expected) => {
    expect(scanPictures(bytes(text))).toBe(expected);
  });

  it.each(LONG_DICTIONARIES)(
    'keeps only what it judges of %s, however long, and answers',
    (_, build, kept, verdict) => {
      // Memory stays constant inside one dictionary: only the keys judge() reads, two tokens of each
      // value at most. pdf-scan-memory.deno.ts scans 5.25 MB and 10 MiB of them under a heap cap.
      const file = build(SHAPE_SIZE);
      const retained = Object.fromEntries([...keptOf(file)].map(([key, tokens]) => [key, tokens.length]));
      expect([retained, scanPictures(file)]).toStrictEqual([kept, verdict]);
    },
  );

  it('ignores dictionaries inside strings and stream data', () => {
    const text =
      '1 0 obj << /Title (<< /Subtype /Image /Width 0 >>) >> endobj\n' +
      '2 0 obj << /Length 40 >> stream\n<< /Subtype /Image /Width 0 /Height 0 >>\nendstream endobj';
    expect(scanPictures(bytes(text))).toBe('ok');
  });
});

describe('isNumberWord', () => {
  /** The old shape: the same words, but a word of digits can split between \d+ and \d* many ways. */
  const AMBIGUOUS = /^[+-]?(?:\d+\.?\d*|\.\d+)$/u;

  it.each(NUMBER_WORDS)('reads %j as a number: %s, as the old shape did', (word, number) => {
    expect([isNumberWord(word), AMBIGUOUS.test(word)]).toStrictEqual([number, number]);
  });

  it('scans words that fail as numbers at their last byte about as fast as ones that pass', () => {
    expect(failingNumberCost()).toBeLessThan(10);
  });
});

describe('readPdfTable and the scan', () => {
  it('refuses the measured worker-killer by its pixel budget, before PDF.js is loaded', async () => {
    await expect(readWorkerKiller()).resolves.toStrictEqual({ failure: 'picture', loaded: false });
  });

  it('answers unreadable when the scan itself throws, instead of throwing', async () => {
    await expect(readWithThrowingScan()).resolves.toBe('unreadable');
  });

  it('answers a file with a 200 KB name instead of throwing', async () => {
    await expect(readLongName()).resolves.toBe('unreadable');
  });
});
