/**
 * The descriptor scrubber (docs/ai.md §4.3; ai/scrub.ts, ai/payload.ts) on numbers whose groups are
 * split by characters other than the ASCII ones: Unicode dashes, the minus sign, and invisible
 * characters such as a soft hyphen or a zero-width space. Text copied out of a PDF statement or a
 * web page carries them. Account and card numbers never leave Nett, however they were written; nor
 * does the owner's display name, whatever script it is written in. Synthetic numbers and names only.
 */
import { assert, constantFrom, property, stringMatching, tuple } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildExplanationRequest } from '../../../src/ai/payload.ts';
import { nameTokens, scrubDescriptor, withoutName } from '../../../src/ai/scrub.ts';

/** Separators a copied statement line can carry between the groups of a number. */
const UNICODE_SEPARATORS = [
  ['an en dash', '–'],
  ['a hyphen', '‐'],
  ['a non-breaking hyphen', '‑'],
  ['a minus sign', '−'],
  ['a full-width hyphen-minus', '－'],
  ['a soft hyphen', '­'],
  ['a zero-width space', '​'],
] as const;

describe('the scrubber, whatever Unicode character separates the groups of a number', () => {
  it.each(UNICODE_SEPARATORS)('a card number grouped by %s becomes #', (_name, sep) => {
    expect(scrubDescriptor(`CARD 4111${sep}1111${sep}1111${sep}1111 SAMPLE`)).toBe('CARD # SAMPLE');
  });

  it.each(UNICODE_SEPARATORS)('an account number grouped by %s becomes #', (_name, sep) => {
    expect(scrubDescriptor(`CEFT TO 0012${sep}3456${sep}7890 SAMPLE AMA`)).toBe('CEFT TO # SAMPLE AMA');
  });

  it.each([
    ['grouped by en dashes', 'CARD XXXX–XXXX–XXXX–1234 SAMPLE'],
    ['in full-width asterisks', 'CARD ＊＊＊＊1234 SAMPLE'],
  ])('a masked card number %s becomes #', (_how, input) => {
    expect(scrubDescriptor(input)).toBe('CARD # SAMPLE');
  });

  it('leaves no group of a grouped card number, for any of them', () => {
    const group4 = stringMatching(/^\d{4}$/u);
    assert(
      property(
        tuple(group4, group4, group4),
        constantFrom(...UNICODE_SEPARATORS.map(([, sep]) => sep)),
        ([a, b, c], sep) => {
          expect(scrubDescriptor(`SAMPLE ${a}${sep}${b}${sep}${c}${sep}1111 SHOP`)).toBe('SAMPLE # SHOP');
        },
      ),
      { numRuns: 100 },
    );
  });

  it('keeps such a number out of the request sent to the model', () => {
    const { request } = buildExplanationRequest({
      words: 'Ama owes me half',
      followUps: [],
      currency: 'LKR',
      payment: {
        transactionId: 'id-bill',
        descriptor: 'CEFT TO 0012–3456–7890 SAMPLE',
        amountMinor: -400_000,
        date: '2026-11-28',
      },
      candidates: [],
      people: [],
      categories: [],
      facts: [],
      ownerName: null,
    });
    expect(request.payment.descriptor).toBe('CEFT TO # SAMPLE');
  });
});

describe('the owner’s own name, in Sinhala or Tamil script', () => {
  it.each([
    ['Sinhala', 'සමන් පෙරේරා', 'ගෙවීම සමන් පෙරේරා'],
    ['Tamil', 'சமந்த பெரேரா', 'கட்டணம் சமந்த பெரேரா'],
  ])('a %s display name is taken out of a descriptor', (_script, ownerName, descriptor) => {
    const tokens = nameTokens(ownerName);
    expect(tokens.length).toBeGreaterThan(0);
    expect(withoutName(descriptor, tokens)).not.toContain(ownerName.split(' ')[1]);
  });
});
