import { formatMoney } from '@nett/core/money.ts';
import { describe, expect, it } from 'vitest';
import { answerFeedback, cashCountLabel, undoFeedback, undoRuleConsequence } from './answer-feedback.ts';

const BASE = { questionId: 'q', transactionId: 't', rule: null, autoResolvedQuestionIds: [] };

describe('answerFeedback', () => {
  it('offers Undo when the answer became a rule', () => {
    expect(
      answerFeedback({ ...BASE, rule: { id: 'r', summary: 'SAMPLE MARKET → Groceries' } }, 'Groceries'),
    ).toStrictEqual({
      message: 'Saved as a rule',
      description: 'SAMPLE MARKET → Groceries.',
      undoRuleId: 'r',
    });
  });

  it('mentions other questions the rule answered', () => {
    const f = answerFeedback(
      { ...BASE, rule: { id: 'r', summary: 'K PERERA → Rent' }, autoResolvedQuestionIds: ['a', 'b'] },
      'Rent',
    );
    expect(f.description).toBe('K PERERA → Rent. Also answered 2 similar questions.');
  });

  it('offers View when there is no rule', () => {
    expect(answerFeedback(BASE, 'It is still pending')).toStrictEqual({
      message: 'Answered: It is still pending',
      description: undefined,
      viewTransactionId: 't',
    });
  });

  it('has nothing to view for questions without a transaction', () => {
    expect(answerFeedback({ ...BASE, transactionId: null }, 'Save count').viewTransactionId).toBeUndefined();
  });
});

describe('undoFeedback', () => {
  it('says how many transactions came back', () => {
    expect(undoFeedback(0)).toBe('Rule removed');
    expect(undoFeedback(1)).toBe('Rule removed. 1 transaction is back in Questions.');
    expect(undoFeedback(3)).toBe('Rule removed. 3 transactions are back in Questions.');
  });
});

describe('cashCountLabel', () => {
  it('formats the counted amount in the question’s own currency', () => {
    expect(cashCountLabel({ amount: { minor: 325_000, currency: 'LKR' }, transaction: null }, 300_000)).toBe(
      formatMoney({ minor: 300_000, currency: 'LKR' }),
    );
    expect(cashCountLabel({ amount: { minor: 5000, currency: 'USD' }, transaction: null }, 4200)).toBe(
      formatMoney({ minor: 4200, currency: 'USD' }),
    );
  });

  it('falls back to rupees when the question carries no amount', () => {
    expect(cashCountLabel({ amount: null, transaction: null }, 100_000)).toBe(
      formatMoney({ minor: 100_000, currency: 'LKR' }),
    );
  });
});

describe('undoRuleConsequence', () => {
  it('says the rule has filed nothing yet when it has not', () => {
    expect(undoRuleConsequence('SAMPLE CAFE is Eating out', 0)).toBe(
      'SAMPLE CAFE is Eating out. It has not filed anything yet.',
    );
  });

  it('says what goes back to Questions, in the singular and the plural, and that it cannot be redone', () => {
    expect(undoRuleConsequence('SAMPLE CAFE is Eating out', 1)).toBe(
      'SAMPLE CAFE is Eating out. The transaction it filed goes back to Questions. This cannot be redone.',
    );
    expect(undoRuleConsequence('SAMPLE CAFE is Eating out', 3)).toBe(
      'SAMPLE CAFE is Eating out. The 3 transactions it filed go back to Questions. This cannot be redone.',
    );
  });
});
