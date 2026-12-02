import { describe, expect, it } from 'vitest';
import { parseFastAdd } from './fast-add.ts';

describe('parseFastAdd', () => {
  it.each([
    ['850 lunch', 85_000, 'lunch'],
    ['lunch 850', 85_000, 'lunch'],
    ['1,250.50 groceries at the market', 125_050, 'groceries at the market'],
    ['Rs 850 tea', 85_000, 'tea'],
    ['Rs. 2000 fuel', 200_000, 'fuel'],
    ['  850   bus fare  ', 85_000, 'bus fare'],
  ])('%j -> %d, %j', (text, minor, description) => {
    expect(parseFastAdd(text, 'LKR')).toStrictEqual({ minor, description });
  });

  it('keeps numbers inside the description', () => {
    expect(parseFastAdd('450 2 coffees', 'LKR')).toStrictEqual({ minor: 45_000, description: '2 coffees' });
  });

  it('accepts an amount alone', () => {
    expect(parseFastAdd('850', 'LKR')).toStrictEqual({ minor: 85_000, description: '' });
  });

  it('finds nothing in plain words', () => {
    expect(parseFastAdd('lunch with Ama', 'LKR')).toStrictEqual({
      minor: null,
      description: 'lunch with Ama',
    });
  });

  it('refuses zero and negative amounts', () => {
    expect(parseFastAdd('0 nothing', 'LKR').minor).toBeNull();
    expect(parseFastAdd('-50 refund', 'LKR').minor).toBeNull();
  });

  it('refuses more decimals than the currency has', () => {
    expect(parseFastAdd('12.345 odd', 'LKR').minor).toBeNull();
  });
});
