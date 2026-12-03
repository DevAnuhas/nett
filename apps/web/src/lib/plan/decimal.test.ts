import { describe, expect, it } from 'vitest';
import { parseScaled } from './decimal.ts';

describe('parseScaled', () => {
  it.each([
    ['35.4554', 6, 35_455_400],
    ['15', 3, 15_000],
    ['2.5', 3, 2500],
    ['1,234.5', 2, 123_450],
    ['0.000001', 6, 1],
    ['999,999,999,999', 3, 999_999_999_999_000],
  ])('%j at scale %d is %d', (text, scale, value) => {
    expect(parseScaled(text, scale)).toBe(value);
  });

  it.each([
    ['1.2345', 3],
    ['abc', 2],
    ['-1', 2],
    ['', 2],
    ['1e3', 2],
    // At most twelve whole digits, even when the scaled value would still be a safe integer.
    ['1,000,000,000,000', 3],
    ['0000000000001', 0],
  ])('refuses %j at scale %d', (text, scale) => {
    expect(parseScaled(text, scale)).toBeNull();
  });

  // A decimal comma would scale the value by a power of ten (35,4554 read as 354554).
  it.each([
    ['2,5', 3],
    ['35,4554', 6],
    ['1,00,000', 6],
    [',5', 3],
    ['1,', 3],
    ['1,2345', 6],
  ])('refuses %j at scale %d: a comma that is not a thousands separator', (text, scale) => {
    expect(parseScaled(text, scale)).toBeNull();
  });
});
