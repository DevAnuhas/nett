/** The merchant-word table behind "Looks like a ..." guesses. */
import { describe, expect, it } from 'vitest';
import { CATEGORY_KEYWORDS, keywordCategory } from '../../src/questions/index.ts';

const categoryOf = (merchant: string | null) => keywordCategory(merchant)?.category ?? null;

describe('keywordCategory', () => {
  it.each([
    ['SAMPLE SUPERMARKET', 'Groceries'],
    ['SAMPLE MARKET 40000011', 'Groceries'],
    ['FOOD CITY SAMPLE', 'Groceries'],
    ['SAMPLE CAFE', 'Eating out'],
    ['SAMPLE CAFÉ', 'Eating out'],
    ['SAMPLE PIZZA RAJAGIRIYA', 'Eating out'],
    ['PICKME SAMPLE', 'Transport'],
    ['SAMPLE FILLING STATION', 'Transport'],
    ['DIALOG SAMPLE', 'Phone & internet'],
    ['SAMPLE PHARMACY', 'Health'],
    ['NETFLIX.COM', 'Subscriptions'],
    ['CEB SAMPLE BILL', 'Utilities'],
  ] as const)('%s -> %s', (merchant, category) => {
    expect(categoryOf(merchant)).toBe(category);
  });

  it.each([['SAMPLE MARKETING'], ['SAMPLE FOOD'], ['CITY SAMPLE'], ['SAMPLE AUTO TRADERS']])(
    'matches whole words only, else nothing: %s',
    (merchant) => {
      expect(categoryOf(merchant)).toBeNull();
    },
  );

  it('prefers the more specific group listed first', () => {
    expect([categoryOf('SAMPLE PHARMACY DELIVERY'), categoryOf('SAMPLE SUPERMARKET CAFE')]).toStrictEqual([
      'Health',
      'Groceries',
    ]);
  });

  it('says why in every group, and names each keyword once', () => {
    const keywords = CATEGORY_KEYWORDS.flatMap((g) => g.keywords);
    expect({
      hints: CATEGORY_KEYWORDS.every((g) => g.hint.startsWith('Looks like ')),
      unique: new Set(keywords).size === keywords.length,
    }).toStrictEqual({ hints: true, unique: true });
  });

  it('has nothing to say without a merchant', () => {
    expect(keywordCategory(null)).toBeNull();
  });
});
