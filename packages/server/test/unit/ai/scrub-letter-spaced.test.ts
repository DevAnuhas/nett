/**
 * The owner's name printed one letter at a time (docs/learned-formats.md §2.2): the scrub finds
 * the name's words anywhere inside a run of single letters and removes them letter by letter,
 * keeping the spaces. Synthetic names only.
 */
import { describe, expect, it } from 'vitest';
import { nameTokens, withoutName } from '../../../src/ai/scrub.ts';

describe('withoutName on letter-spaced names', () => {
  const tokens = nameTokens('Kamal Samplename');

  it('removes a name word printed one letter at a time, at any offset in the run', () => {
    const sent = withoutName('M R S A M P L E N A M E', tokens, { keepMask: true });
    expect(sent.replaceAll(' ', '')).toBe('MR');
    expect(sent).toHaveLength('M R S A M P L E N A M E'.length - 'SAMPLENAME'.length);
  });

  it('marks it in a category descriptor as an ordinary name word is', () => {
    expect(withoutName('PAID K A M A L', tokens)).not.toMatch(/K A M A L/u);
  });

  it('leaves other letter runs alone', () => {
    expect(withoutName('R E F U N D', tokens, { keepMask: true })).toBe('R E F U N D');
  });
});
