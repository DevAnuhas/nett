/**
 * The byte scan of a PDF's declared pictures (docs/learned-formats.md §7.1): sizes must be two
 * positive numbers within the limit, names are read with their # escapes, and strings and stream
 * data are never mistaken for dictionaries.
 */
import { describe, expect, it } from 'vitest';
import { scanPictures } from '../../src/formats/pdf-scan.ts';

const bytes = (text: string) => Uint8Array.from(text, (c) => c.codePointAt(0) ?? 0);

describe('scanPictures', () => {
  it.each([
    [
      'a small picture',
      '1 0 obj << /Type /XObject /Subtype /Image /Width 2 /Height 3 >> stream\nxx\nendstream',
      'ok',
    ],
    ['abbreviated sizes', '<< /Subtype /Image /W 2 /H 3 >>', 'ok'],
    ['no pictures at all', '<< /Type /Page /MediaBox [0 0 595 842] >>', 'ok'],
    ['over 16 megapixels', '<< /Subtype /Image /Width 4001 /Height 4000 >>', 'too_large'],
    ['at 16 megapixels exactly', '<< /Subtype /Image /Width 4000 /Height 4000 >>', 'ok'],
    ['a width left out', '<< /Subtype /Image /Height 3 >>', 'no_size'],
    ['a width of 0', '<< /Subtype /Image /Width 0 /Height 3 >>', 'no_size'],
    ['a negative height', '<< /Subtype /Image /Width 2 /Height -3 >>', 'no_size'],
    ['a size by reference', '<< /Subtype /Image /Width 12 0 R /Height 3 >>', 'no_size'],
    ['a name with a # escape', '<< /Subtype /Im#61ge /Width 5000 /Height 5000 >>', 'too_large'],
    [
      'nested dictionaries',
      '<< /Subtype /Image /DecodeParms << /K -1 >> /Width 5000 /Height 5000 >>',
      'too_large',
    ],
  ])('%s', (_, text, expected) => {
    expect(scanPictures(bytes(text))).toBe(expected);
  });

  it('ignores dictionaries inside strings and stream data', () => {
    const text =
      '1 0 obj << /Title (<< /Subtype /Image /Width 0 >>) >> endobj\n' +
      '2 0 obj << /Length 40 >> stream\n<< /Subtype /Image /Width 0 /Height 0 >>\nendstream endobj';
    expect(scanPictures(bytes(text))).toBe('ok');
  });
});
