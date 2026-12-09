import { describe, expect, it } from 'vitest';
import { cadenceLabel, chargeCount, evidenceDates, expectedLine } from './recurring';

const TODAY = '2026-12-02';

describe('recurring charge wording (the iPhone app’s)', () => {
  it('says the cadence as a word, capitalised', () => {
    expect(cadenceLabel('weekly')).toBe('Weekly');
    expect(cadenceLabel('monthly')).toBe('Monthly');
    expect(cadenceLabel('quarterly')).toBe('Quarterly');
    expect(cadenceLabel('yearly')).toBe('Yearly');
  });

  it('counts the statement charges behind a suggestion, singular and plural', () => {
    expect(chargeCount(1)).toBe('1 statement charge');
    expect(chargeCount(4)).toBe('4 statement charges');
  });

  it('dates the evidence as every other date in Nett does, never as raw ISO dates', () => {
    expect(
      evidenceDates([{ date: '2026-09-26' }, { date: '2026-10-26' }, { date: '2026-11-26' }], TODAY),
    ).toBe('26 Sep · 26 Oct · 26 Nov');
    expect(evidenceDates([{ date: '2025-12-26' }, { date: '2026-01-26' }], TODAY)).toBe(
      '26 Dec 2025 · 26 Jan',
    );
  });

  it('keeps a date it cannot read as it came, never failing the whole card', () => {
    expect(evidenceDates([{ date: '2026-11-26' }, { date: 'late Nov' }], TODAY)).toBe('26 Nov · late Nov');
  });

  it('says when the next charge is expected, or that it is waiting for one', () => {
    expect(expectedLine('2026-12-26', TODAY)).toBe('Expected around 26 Dec');
    expect(expectedLine('2027-01-26', TODAY)).toBe('Expected around 26 Jan 2027');
    expect(expectedLine(null, TODAY)).toBe('Waiting for the next charge');
  });

  it('waits rather than print a date it cannot read', () => {
    expect(expectedLine('soon', TODAY)).toBe('Waiting for the next charge');
  });
});
