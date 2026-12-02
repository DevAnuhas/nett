import { describe, expect, it } from 'vitest';
import type { QuestionOption } from '@nett/core/types.ts';
import { isDestructive, splitOptions } from './options.ts';

const groceries: QuestionOption = {
  id: 'a',
  label: 'Groceries',
  action: { type: 'categorize', categoryId: 'c1' },
  rulable: true,
};
const eating: QuestionOption = {
  id: 'b',
  label: 'Eating out',
  action: { type: 'categorize', categoryId: 'c2' },
  rulable: true,
};
const other: QuestionOption = {
  id: 'other',
  label: 'Something else',
  action: { type: 'something_else' },
  rulable: false,
};

describe('splitOptions', () => {
  it('separates the something-else option from the choices', () => {
    expect(splitOptions([groceries, eating, other])).toStrictEqual({ choices: [groceries, eating], other });
  });

  it('copes with no something-else option', () => {
    expect(splitOptions([groceries])).toStrictEqual({ choices: [groceries], other: null });
  });
});

describe('isDestructive', () => {
  it('flags voiding', () => {
    expect(isDestructive({ type: 'void', reason: 'cancelled' })).toBe(true);
    expect(isDestructive({ type: 'void_transaction', transactionId: 't' })).toBe(true);
  });

  it('does not flag classification', () => {
    expect(isDestructive(groceries.action)).toBe(false);
    expect(isDestructive({ type: 'keep' })).toBe(false);
    expect(isDestructive({ type: 'skip_savings' })).toBe(false);
  });
});
