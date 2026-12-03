import { describe, expect, it } from 'vitest';
import { monthDays, monthLabel, shiftMonth, trackFromLine } from './track-from';

describe('monthDays (the picker grid, Monday first)', () => {
  it('pads to the Monday before the 1st and lists every day of the month', () => {
    // 1 Nov 2026 is a Sunday: six blanks, then 1..30.
    const days = monthDays('2026-11');
    expect([days.slice(0, 7), days.length, days.at(-1)]).toStrictEqual([
      [null, null, null, null, null, null, '2026-11-01'],
      36,
      '2026-11-30',
    ]);
  });

  it('starts on Monday without padding when the 1st is a Monday', () => {
    expect(monthDays('2027-02').slice(0, 2)).toStrictEqual(['2027-02-01', '2027-02-02']);
  });

  it('knows leap Februaries', () => {
    expect([monthDays('2028-02').at(-1), monthDays('2027-02').at(-1)]).toStrictEqual([
      '2028-02-29',
      '2027-02-28',
    ]);
  });
});

describe('shiftMonth and monthLabel', () => {
  it('steps across years both ways', () => {
    expect([shiftMonth('2026-12', 1), shiftMonth('2026-01', -1), shiftMonth('2026-11', 0)]).toStrictEqual([
      '2027-01',
      '2025-12',
      '2026-11',
    ]);
  });

  it('names a month for the picker heading', () => {
    expect(monthLabel('2026-11')).toBe('November 2026');
  });
});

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
