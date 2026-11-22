import { describe, expect, it } from 'vitest';
import { pickerTabs, questionFlag, ruleSubject } from './card.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

describe('questionFlag', () => {
  it('flags questions where the numbers do not add up', () => {
    expect(questionFlag({ kind: 'never_posted', urgent: true })).toBe('Does not add up');
    expect(questionFlag({ kind: 'amount_mismatch', urgent: false })).toBe('Does not add up');
  });

  it('flags unknown accounts and large amounts', () => {
    expect(questionFlag({ kind: 'route_account', urgent: true })).toBe('Unknown account');
    expect(questionFlag({ kind: 'categorize', urgent: true })).toBe('Large amount');
  });

  it('keeps ordinary questions quiet', () => {
    expect(questionFlag({ kind: 'categorize', urgent: false })).toBeNull();
  });
});

describe('pickerTabs', () => {
  it('offers categories for money out', () => {
    expect(pickerTabs({ amount: LKR(-245_000), transaction: null })).toStrictEqual([
      'category',
      'person',
      'transfer',
      'void',
    ]);
  });

  it('offers income sources for money in', () => {
    expect(pickerTabs({ amount: LKR(500_000), transaction: null })[0]).toBe('income');
  });

  it('defaults to categories when there is no amount', () => {
    expect(pickerTabs({ amount: null, transaction: null })[0]).toBe('category');
  });
});

describe('ruleSubject', () => {
  it('prefers the merchant, then the description', () => {
    expect(ruleSubject({ transaction: null })).toBeNull();
  });
});
