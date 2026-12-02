import { describe, expect, it } from 'vitest';
import { answerFeedback, undoFeedback } from './answer-feedback.ts';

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
