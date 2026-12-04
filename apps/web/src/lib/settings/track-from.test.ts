import { describe, expect, it } from 'vitest';
import { startOverConsequence, trackFromLine } from './track-from';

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

describe('startOverConsequence', () => {
  it('names the first day Nett counts afterwards, in the app’s words', () => {
    expect(startOverConsequence('2026-11-01', '2026-12-04')).toBe(
      'Everything listed under Deletes goes, for good. Then Nett counts from 1 Nov and you set it up again.',
    );
  });

  it('gives the year of a day in another year', () => {
    expect(startOverConsequence('2025-12-01', '2026-01-04')).toBe(
      'Everything listed under Deletes goes, for good. Then Nett counts from 1 Dec 2025 and you set it up again.',
    );
  });
});
