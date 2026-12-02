/** A spending question's best guess and why (§6.1): history, a merchant word, most used, else none. */
import { describe, expect, it } from 'vitest';
import { categoryGuess } from '../../src/reconcile/index.ts';
import type { OptionPool } from '../../src/questions/index.ts';
import type { RuleAction } from '../../src/types.ts';

const pool: OptionPool = {
  categories: [
    { id: 'groceries', name: 'Groceries' },
    { id: 'eating-out', name: 'Eating out' },
    { id: 'shopping', name: 'Shopping' },
  ],
  people: [{ id: 'kamal', name: 'Kamal Silva', owesMeMinor: 0 }],
  ownPlaces: [],
  incomeSources: [],
  mostUsedCategoryId: 'shopping',
};
const eatingOut: RuleAction = { type: 'categorize', categoryId: 'eating-out' };
const groceries: RuleAction = { type: 'categorize', categoryId: 'groceries' };

function guess(merchant: string | null, history?: RuleAction[], over: Partial<OptionPool> = {}) {
  const choice = categoryGuess({ merchant, history, pool: { ...pool, ...over }, direction: 'debit' });
  return choice === null ? null : [choice.label, choice.hint];
}

describe('categoryGuess', () => {
  it('1. follows the merchant history, counting the run of identical last visits', () => {
    expect([
      guess('SAMPLE SHOP', [eatingOut]),
      guess('SAMPLE SHOP', [eatingOut, eatingOut, groceries]),
      guess('SAMPLE SHOP', [eatingOut, eatingOut, eatingOut]),
      guess('SAMPLE SHOP', [{ type: 'tag', projectId: 'p' }, groceries]),
    ]).toStrictEqual([
      ['Eating out', 'Like your last visit'],
      ['Eating out', 'Like your last 2 visits'],
      ['Eating out', 'Like your last 3 visits'],
      ['Groceries', 'Like your last visit'],
    ]);
  });

  it('1. history beats a merchant word, and can name a person', () => {
    expect([
      guess('SAMPLE CAFE', [groceries]),
      guess('SAMPLE SHOP', [{ type: 'person', personId: 'kamal' }]),
    ]).toStrictEqual([
      ['Groceries', 'Like your last visit'],
      ['Kamal Silva owes me', 'Like your last visit'],
    ]);
  });

  it('2. reads a common merchant word', () => {
    expect(guess('SAMPLE CAFE')).toStrictEqual(['Eating out', 'Looks like a café or restaurant']);
  });

  it('2. skips a merchant word whose category the user does not have', () => {
    expect(guess('SAMPLE PHARMACY')).toStrictEqual(['Shopping', 'Your most used category']);
  });

  it('3. falls back to the most used category, and 4. to none', () => {
    expect([guess('SAMPLE SHOP'), guess('SAMPLE SHOP', [], { mostUsedCategoryId: null })]).toStrictEqual([
      ['Shopping', 'Your most used category'],
      null,
    ]);
  });
});
