import { describe, expect, it } from 'vitest';
import type { QuestionGroup, TransactionListItem } from '@nett/server/contracts.ts';
import { groupTarget, questionTarget } from './options';

const OTHER = {
  id: 'other',
  label: 'Something else',
  action: { type: 'something_else' },
  rulable: false,
} as const;

function item(minor: number): TransactionListItem {
  return {
    id: 't1',
    kind: 'purchase',
    state: 'confirmed',
    source: 'statement',
    purchaseDate: '2026-11-28',
    postedDate: '2026-11-28',
    occurredAt: null,
    description: 'SAMPLE CAFE',
    merchant: 'SAMPLE CAFE',
    account: null,
    amount: { minor, currency: 'LKR' },
    counterpartLabel: 'Uncategorised',
    projectId: null,
    confidence: 0,
    hasOpenQuestion: true,
    original: null,
  };
}

function group(sample: TransactionListItem[], partial: Partial<QuestionGroup> = {}): QuestionGroup {
  return {
    key: 'm:out:SAMPLE CAFE',
    label: 'SAMPLE CAFE',
    kind: 'categorize',
    count: 41,
    total: { minor: 1_845_025, currency: 'LKR' },
    firstDate: '2026-08-02',
    lastDate: '2026-11-28',
    options: [OTHER],
    bestOptionId: 'other',
    representativeQuestionId: 'q1',
    sample,
    ...partial,
  };
}

describe('picker targets (Something else)', () => {
  it('lets a single question be filed anywhere, voided, and remembered or not', () => {
    const target = questionTarget({
      prompt: 'Rs 850.00 at SAMPLE CAFE. What was it?',
      amount: null,
      transaction: item(-85_000),
    });
    expect(target).toStrictEqual({
      prompt: 'Rs 850.00 at SAMPLE CAFE. What was it?',
      tabs: ['category', 'person', 'transfer', 'void'],
      subject: 'SAMPLE CAFE',
      alwaysRule: false,
    });
  });

  it('files a group only where a rule can follow: no "didn’t happen", and always remembered', () => {
    expect(groupTarget(group([item(-85_000)]))).toStrictEqual({
      prompt: 'SAMPLE CAFE, 41 times. What is it?',
      tabs: ['category', 'person', 'transfer'],
      subject: 'SAMPLE CAFE',
      alwaysRule: true,
    });
  });

  it('offers income first for money coming in, from the sample or else from the options', () => {
    expect(groupTarget(group([item(250_000)])).tabs[0]).toBe('income');
    const incomeOption = {
      id: 'a',
      label: 'Salary',
      action: { type: 'income', incomeAccountId: 'i1' },
      rulable: true,
    } as const;
    expect(groupTarget(group([], { options: [incomeOption, OTHER] })).tabs[0]).toBe('income');
    expect(groupTarget(group([])).tabs[0]).toBe('category');
  });
});
