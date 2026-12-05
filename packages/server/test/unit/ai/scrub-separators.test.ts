/**
 * The descriptor scrubber (docs/ai.md §4, §4.3; ai/scrub.ts) on numbers written in ways the first
 * cases did not cover: card numbers grouped with slashes, underscores or dots (masked or not), and
 * digits in other scripts (Sinhala lith digits, Tamil digits, full-width digits). Account and card
 * numbers never leave Nett, however the bank or merchant wrote them. Synthetic numbers only.
 */
import { assert, constantFrom, property, stringMatching, tuple } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { scrubDescriptor } from '../../../src/ai/scrub.ts';

describe('the scrubber, whatever separates the groups of a number', () => {
  it.each([
    ['CARD 4111/1111/1111/1111 SAMPLE', 'CARD # SAMPLE'],
    ['CARD 4111_1111_1111_1111 SAMPLE', 'CARD # SAMPLE'],
    ['CARD 4111.1111.1111.1111 SAMPLE', 'CARD # SAMPLE'],
    ['CARD 4111.XXXX.XXXX.1111 SAMPLE', 'CARD # SAMPLE'],
    ['CARD 4111/****/****/1111 SAMPLE', 'CARD # SAMPLE'],
  ])('%s → %s', (input, expected) => {
    expect(scrubDescriptor(input)).toBe(expected);
  });

  it('leaves no group of a grouped card number, for any separator a bank might print', () => {
    assert(
      property(
        tuple(stringMatching(/^\d{4}$/u), stringMatching(/^\d{4}$/u), stringMatching(/^\d{4}$/u)),
        constantFrom(' ', '-', '.', '/', '_'),
        ([a, b, c], sep) => {
          const scrubbed = scrubDescriptor(`SAMPLE ${a}${sep}${b}${sep}${c}${sep}1111 SHOP`);
          expect(scrubbed).toBe('SAMPLE # SHOP');
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('the scrubber, whatever script the digits are in', () => {
  it.each([
    ['Sinhala lith digits', 'ACC ෧෨෩෪෫෬෭෮ SAMPLE'],
    ['Tamil digits', 'ACC ௧௨௩௪௫௬௭௮ SAMPLE'],
    ['full-width digits', 'ACC １２３４５６７８ SAMPLE'],
    ['mixed scripts', 'ACC ௧௨௩4567෮ SAMPLE'],
  ])('a long number in %s becomes #', (_script, input) => {
    expect(scrubDescriptor(input)).toBe('ACC # SAMPLE');
  });
});
