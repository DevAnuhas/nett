/**
 * Where a one-time code could be, in a name or a note (D-139): 4 to 8 digits in any script, alone
 * or in groups joined by a space, a dash or a dot, with no exception.
 */
import { describe, expect, it } from 'vitest';
import { asciiDigits, holdsCodeRun } from '../../src/parsers/shared/digits.ts';

describe('holdsCodeRun', () => {
  it.each([
    ['a run alone', 'SAMPLE 482913'],
    ['groups a space apart', 'SAMPLE 482 913'],
    ['groups joined by a dash', 'SAMPLE 482-913'],
    ['pairs', '48-29-13'],
    ['groups joined by a dot', '482.913'],
    ['digits glued to letters', 'CAFE482913'],
    ['one group of code length beside others', '12 3456 78901'],
    ['Sinhala digits', '෦෦෦෦෦෦'],
    ['Tamil digits', '௦௦௦௦௦௦'],
    ['Devanagari digits', '००००००'],
    ['full-width digits', '４８２９１３'],
    ['groups joined by stars', '48*29*13'],
    ['groups joined by slashes', '48/29/13'],
    ['groups joined by colons', '48:29:13'],
    ['groups joined by commas', '482,913'],
    ['groups joined by underscores', '48_29_13'],
  ])('finds %s', (_name, text) => {
    expect(holdsCodeRun(text)).toBe(true);
  });

  it.each([
    ['a name with no digits', 'SAMPLE STORE - NUGEGOD'],
    ['a short number', 'SAMPLE CAFE COLOMBO 05'],
    ['an account number', 'Funds Transfer 8000000001'],
    ['groups too short in all', 'GATE 1 2 3'],
  ])('finds none in %s', (_name, text) => {
    expect(holdsCodeRun(text)).toBe(false);
  });
});

describe('asciiDigits', () => {
  it('reads a digit in any script as its ASCII digit', () => {
    expect(asciiDigits('١٤-١١-٢٠٢٦ ௧௪')).toBe('14-11-2026 14');
  });
});
