import { describe, expect, it } from 'vitest';
import { parseScaled } from './decimal.ts';

describe('parseScaled', () => {
  it.each([
    ['35.4554', 6, 35_455_400],
    ['15', 3, 15_000],
    ['2.5', 3, 2500],
    ['1,234.5', 2, 123_450],
    ['0.000001', 6, 1],
  ])('%j at scale %d is %d', (text, scale, value) => {
    expect(parseScaled(text, scale)).toBe(value);
  });

  it.each([
    ['1.2345', 3],
    ['abc', 2],
    ['-1', 2],
    ['', 2],
    ['1e3', 2],
  ])('refuses %j at scale %d', (text, scale) => {
    expect(parseScaled(text, scale)).toBeNull();
  });
});
