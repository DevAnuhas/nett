import { describe, expect, it } from 'vitest';
import { routeAnswerInput } from './answer-input';

const Q = '0b3f1c2e-0005-4000-8000-000000000001';
const CATEGORY = '0b3f1c2e-0002-4000-8000-000000000010';

describe('routeAnswerInput', () => {
  it('passes every answer the resolve_question schema accepts straight through', () => {
    expect(routeAnswerInput({ questionId: Q, optionId: 'a', saveAsRule: true })).toMatchObject({
      kind: 'answer',
      input: { questionId: Q, optionId: 'a', saveAsRule: true },
    });
    expect(
      routeAnswerInput({ questionId: Q, custom: { type: 'categorize', categoryId: CATEGORY } }),
    ).toMatchObject({ kind: 'answer' });
  });

  it('routes "Sold something" to the asset-sale adapter while the schema does not know it', () => {
    expect(
      routeAnswerInput({ questionId: Q, custom: { type: 'asset_sale' }, saveAsRule: false }),
    ).toStrictEqual({
      kind: 'asset_sale',
      questionId: Q,
    });
  });

  it('refuses a malformed asset sale instead of guessing', () => {
    expect(routeAnswerInput({ questionId: 'nope', custom: { type: 'asset_sale' } }).kind).toBe('invalid');
    expect(routeAnswerInput({ questionId: Q, custom: { type: 'asset_sale', extra: 1 } }).kind).toBe(
      'invalid',
    );
    expect(routeAnswerInput({ questionId: Q, optionId: 'a', custom: { type: 'asset_sale' } }).kind).toBe(
      'invalid',
    );
  });

  it('refuses anything else', () => {
    expect(routeAnswerInput(null).kind).toBe('invalid');
    expect(routeAnswerInput({ questionId: Q }).kind).toBe('invalid');
    expect(routeAnswerInput({ questionId: Q, custom: { type: 'rob_bank' } }).kind).toBe('invalid');
  });
});
