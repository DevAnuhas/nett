import { describe, expect, it } from 'vitest';
import { COMMA_REFUSAL } from '@/lib/format/number-input';
import { parseScaled, scaledField } from './decimal.ts';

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

describe('scaledField', () => {
  const PRICE = { scale: 6, example: '35.4554' };

  it('reads a price, and says nothing while it is empty', () => {
    expect(scaledField('35.4554', PRICE)).toStrictEqual({ value: 35_455_400, refusal: null });
    expect(scaledField('', PRICE)).toStrictEqual({ value: null, refusal: null });
    expect(scaledField('   ', PRICE)).toStrictEqual({ value: null, refusal: null });
  });

  it('says why it cannot read the text, so a field is never marked wrong without a reason', () => {
    expect(scaledField('abc', PRICE)).toStrictEqual({ value: null, refusal: 'Enter a number like 35.4554' });
    expect(scaledField('35,4554', PRICE)).toStrictEqual({ value: null, refusal: COMMA_REFUSAL });
    expect(scaledField('1234567890123', PRICE)).toStrictEqual({
      value: null,
      refusal: 'Enter a smaller number',
    });
  });

  it('says how many decimals it takes, in the singular for one', () => {
    expect(scaledField('35.45545678', PRICE)).toStrictEqual({
      value: null,
      refusal: 'Use at most 6 decimals',
    });
    expect(scaledField('2.5555', { scale: 3, example: '15' })).toStrictEqual({
      value: null,
      refusal: 'Use at most 3 decimals',
    });
    expect(scaledField('1.25', { scale: 1, example: '15' })).toStrictEqual({
      value: null,
      refusal: 'Use at most 1 decimal',
    });
  });
});
