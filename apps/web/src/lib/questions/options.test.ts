import { describe, expect, it } from 'vitest';
import type { QuestionOption } from '@nett/core/types.ts';
import { isCashCount, isDestructive, splitOptions, tappableChoices } from './options.ts';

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

describe('isCashCount', () => {
  it('flags the cash count, which needs an amount', () => {
    expect(isCashCount({ type: 'cash_count' })).toBe(true);
  });

  it('does not flag one-tap answers', () => {
    expect(isCashCount(groceries.action)).toBe(false);
    expect(isCashCount(other.action)).toBe(false);
  });
});

describe('tappableChoices', () => {
  const cash: QuestionOption = {
    id: 'cash',
    label: 'Save count',
    action: { type: 'cash_count' },
    rulable: false,
  };

  it('keeps every choice but something else on an ordinary card', () => {
    expect(tappableChoices([groceries, eating, other])).toStrictEqual([groceries, eating]);
  });

  it('has none on a cash-count card: it is answered with an amount in its own form', () => {
    expect(tappableChoices([cash])).toStrictEqual([]);
    expect(tappableChoices([cash, other])).toStrictEqual([]);
  });
});
