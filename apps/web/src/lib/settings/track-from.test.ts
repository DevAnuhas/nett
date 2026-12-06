import { describe, expect, it } from 'vitest';
import { trackFromLine } from './track-from';

describe('trackFromLine', () => {
  it("says the day nett starts counting from (the owner's words)", () => {
    expect(trackFromLine('2026-11-01', '2026-12-04')).toBe('nett starts counting from 1 Nov');
  });

  it('says plainly that everything counts when no day was chosen (existing owners, the demo)', () => {
    expect(trackFromLine(null, '2026-12-04')).toBe(
      "nett counts everything you've added. Pick a day to start counting from.",
    );
  });
});
