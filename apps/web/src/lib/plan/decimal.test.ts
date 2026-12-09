import { describe, expect, it } from 'vitest';
import { COMMA_REFUSAL } from '@/lib/format/number-input';
import { parseScaled, QUANTITY, scaledField, UNIT_PRICE } from './decimal.ts';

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
    // At most twelve significant whole digits (leading zeros do not count), even when the scaled
    // value would still be a safe integer.
    ['1,000,000,000,000', 3],
    ['1000000000000', 0],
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

describe('scaledField', () => {
  it('reads a price, and says nothing while it is empty', () => {
    expect(scaledField('35.4554', UNIT_PRICE)).toStrictEqual({ value: 35_455_400, refusal: null });
    expect(scaledField('', UNIT_PRICE)).toStrictEqual({ value: null, refusal: null });
    expect(scaledField('   ', UNIT_PRICE)).toStrictEqual({ value: null, refusal: null });
  });

  it('refuses a price it cannot read in the iPhone app’s words', () => {
    const words = 'Type the price per unit, up to six decimals, like 35.4554.';
    expect(scaledField('abc', UNIT_PRICE)).toStrictEqual({ value: null, refusal: words });
    expect(scaledField('35.45545678', UNIT_PRICE)).toStrictEqual({ value: null, refusal: words });
    expect(scaledField('35,4554', UNIT_PRICE)).toStrictEqual({ value: null, refusal: COMMA_REFUSAL });
  });

  it('refuses a quantity it cannot read in the iPhone app’s words', () => {
    const words = 'Type how many units, like 15 or 2.5.';
    expect(scaledField('abc', QUANTITY)).toStrictEqual({ value: null, refusal: words });
    expect(scaledField('2.5555', QUANTITY)).toStrictEqual({ value: null, refusal: words });
  });

  it('refuses a number too large to hold, and says so', () => {
    expect(scaledField('1234567890123', UNIT_PRICE)).toStrictEqual({
      value: null,
      refusal: 'Enter a smaller number',
    });
  });

  it('does not count leading zeros towards the size of a number', () => {
    expect(scaledField('0000000000001', UNIT_PRICE)).toStrictEqual({ value: 1_000_000, refusal: null });
    expect(scaledField('0000000000002.5', QUANTITY)).toStrictEqual({ value: 2500, refusal: null });
    expect(parseScaled('000000000000000000035.4554', 6)).toBe(35_455_400);
  });
});
