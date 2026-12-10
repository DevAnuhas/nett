/**
 * Letter-spaced words (docs/learned-formats.md §2.2): a PDF often prints a heading or a name one
 * letter at a time, which reads as one-letter words. The month mask finds month and day names
 * anywhere inside such a run, in every container. Synthetic words only.
 */
import { describe, expect, it } from 'vitest';
import { letterSpacedRuns } from '../../src/parsers/shared/text.ts';
import { maskValues } from '../../src/formats/sample.ts';

describe('letterSpacedRuns', () => {
  it('finds runs of three or more single letters each separated by one space', () => {
    expect(letterSpacedRuns('Paid M R S A M P L E today').map((r) => r.letters)).toStrictEqual(['MRSAMPLE']);
    expect(letterSpacedRuns('A B and C D E').map((r) => r.letters)).toStrictEqual(['CDE']);
  });

  it('leaves ordinary words and two-letter runs alone', () => {
    expect(letterSpacedRuns('SAMPLE GROCER A B')).toStrictEqual([]);
  });

  it('gives each letter’s place in the text', () => {
    expect(letterSpacedRuns('xx N O V')).toStrictEqual([{ letters: 'NOV', positions: [3, 5, 7] }]);
  });
});

describe('maskValues on letter-spaced words', () => {
  it.each([
    ['N O V 2026', '@ @ @ ####'],
    ['P E R I O D : N O V E M B E R', 'P E R I O D : @ @ @ @ @ @ @ @'],
    ['S A M P L E', 'S A M P L E'],
    ['2 6 N O V', '# # @ @ @'],
  ])('%s', (text, masked) => {
    expect(maskValues(text)).toBe(masked);
  });

  it('masks a month name found at any offset inside the run', () => {
    expect(maskValues('X N O V Y')).toBe('X @ @ @ Y');
  });
});
