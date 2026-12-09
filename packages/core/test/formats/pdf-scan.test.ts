/**
 * The byte scan of a PDF's declared pictures (docs/learned-formats.md §7.1): sizes must be two
 * positive numbers within the limit, the whole file's pictures within its budget, names are read
 * with their # escapes, strings and stream data are never mistaken for dictionaries, and a token
 * of any length is read without throwing. The same cases run under `deno test` (pdf-scan.deno.ts).
 */
import { describe, expect, it } from 'vitest';
import { scanPictures } from '../../src/formats/pdf-scan.ts';
import {
  bytes,
  readLongName,
  readWithThrowingScan,
  readWorkerKiller,
  SCAN_CASES,
} from './support/pdf-scan-cases.ts';

describe('scanPictures', () => {
  it.each(SCAN_CASES)('%s', (_, text, expected) => {
    expect(scanPictures(bytes(text))).toBe(expected);
  });

  it('ignores dictionaries inside strings and stream data', () => {
    const text =
      '1 0 obj << /Title (<< /Subtype /Image /Width 0 >>) >> endobj\n' +
      '2 0 obj << /Length 40 >> stream\n<< /Subtype /Image /Width 0 /Height 0 >>\nendstream endobj';
    expect(scanPictures(bytes(text))).toBe('ok');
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
