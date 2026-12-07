/** Open questions, one of each interesting kind. Synthetic only. */
import type { QuestionOption } from '@nett/core/types.ts';
import type { QuestionCard, QuestionCardBase } from '@nett/server/contracts.ts';
import { ACCOUNT_IDS, CATEGORY_IDS, PERSON_IDS, lkr } from './common';
import { fixtureTransaction } from './transactions';

const OTHER: QuestionOption = {
  id: 'other',
  label: 'Something else',
  action: { type: 'something_else' },
  rulable: false,
};

function question(
  partial: Pick<QuestionCardBase, 'id' | 'kind' | 'prompt' | 'options' | 'bestOptionId'> &
    Partial<QuestionCardBase>,
): QuestionCard {
  return {
    detail: null,
    amount: null,
    urgent: false,
    transaction: null,
    createdAt: '2026-12-01T18:13:05+05:30',
    // The AI fields (phase B): nothing pre-selected and no remembered split, until phase C shows them.
    provenance: 'none',
    preselectedOptionId: null,
    proposal: null,
    ...partial,
  };
}

export const questions: QuestionCard[] = [
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000001',
    kind: 'categorize',
    prompt: 'Rs 2,450.00 at SAMPLE MARKET on 1 Dec. What was it?',
    detail: 'ComBank Everyday, from an SMS',
    amount: lkr('-2,450.00'),
    transaction: fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000001'),
    bestOptionId: 'a',
    options: [
      {
        id: 'a',
        label: 'Groceries',
        hint: 'Like your last 2 visits',
        action: { type: 'categorize', categoryId: CATEGORY_IDS.groceries },
        rulable: true,
      },
      {
        id: 'b',
        label: 'Eating out',
        action: { type: 'categorize', categoryId: CATEGORY_IDS.eatingOut },
        rulable: true,
      },
      {
        id: 'c',
        label: 'Shopping',
        action: { type: 'categorize', categoryId: CATEGORY_IDS.shopping },
        rulable: true,
      },
      OTHER,
    ],
  }),
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000002',
    kind: 'transfer_or_spend',
    prompt: 'Rs 15,000.00 to K PERERA on 28 Nov. What was it?',
    detail: 'ComBank Everyday, from the November statement',
    amount: lkr('-15,000.00'),
    urgent: true,
    transaction: fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000005'),
    bestOptionId: 'a',
    options: [
      {
        id: 'a',
        label: 'Rent',
        action: { type: 'categorize', categoryId: CATEGORY_IDS.rent },
        rulable: true,
      },
      {
        id: 'b',
        label: 'Kamal owes me',
        action: { type: 'person', personId: PERSON_IDS.kamal },
        rulable: true,
      },
      {
        id: 'c',
        label: 'Transfer to Sampath Savings',
        action: { type: 'transfer', toAccountId: ACCOUNT_IDS.sampath },
        rulable: true,
      },
      OTHER,
    ],
  }),
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000003',
    kind: 'fee_pattern',
    prompt: 'Sampath took Rs 5,030.00 at an ATM on 26 Nov. Is Rs 30.00 of it a fee?',
    detail: 'Asked once. Your answer applies to every Sampath ATM withdrawal like this.',
    amount: lkr('-5,030.00'),
    bestOptionId: 'a',
    options: [
      {
        id: 'a',
        label: 'Yes, Rs 30.00 is a fee',
        action: { type: 'fee_split', feeMinor: 3000 },
        rulable: false,
      },
      { id: 'b', label: 'No, it was all cash', action: { type: 'no_fee' }, rulable: false },
    ],
  }),
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000004',
    kind: 'never_posted',
    prompt: 'Rs 1,250.00 at SAMPLE FOOD DELIVERY on 21 Nov never reached your statement.',
    detail: 'Card purchases usually post within 6 days.',
    amount: lkr('-1,250.00'),
    urgent: true,
    transaction: fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000006'),
    bestOptionId: 'a',
    options: [
      {
        id: 'a',
        label: 'It was cancelled',
        hint: 'Remove it from your balance',
        action: { type: 'void', reason: 'never_posted' },
        rulable: false,
      },
      {
        id: 'b',
        label: 'It is still pending',
        hint: 'Keep it as an estimate',
        action: { type: 'keep' },
        rulable: false,
      },
    ],
  }),
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000005',
    kind: 'cash_count',
    prompt: 'How much cash do you have right now?',
    detail: 'Nett expects Rs 3,250.00. The difference is saved as untracked cash spending.',
    bestOptionId: 'a',
    options: [{ id: 'a', label: 'Save count', action: { type: 'cash_count' }, rulable: false }],
  }),
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000006',
    kind: 'savings_transfer',
    prompt: 'Payday. Move Rs 50,000.00 to Sampath Savings first?',
    detail: '20% of Rs 250,000.00, as planned.',
    amount: lkr('50,000.00'),
    bestOptionId: 'a',
    options: [
      {
        id: 'a',
        label: 'Move Rs 50,000.00',
        action: { type: 'confirm_savings', amountMinor: 5_000_000 },
        rulable: false,
      },
      { id: 'b', label: 'Skip this month', action: { type: 'skip_savings' }, rulable: false },
    ],
  }),
  question({
    id: '0b3f1c2e-0005-4000-8000-000000000007',
    kind: 'transfer_or_spend',
    prompt: 'Rs 2,200.00 came into ComBank Everyday on 30 Nov. What was it?',
    detail: 'From an SMS. Bank SMS do not say who paid.',
    amount: lkr('2,200.00'),
    transaction: fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000018'),
    bestOptionId: 'a',
    options: [
      {
        id: 'a',
        label: 'Kamal paid me back',
        hint: 'Kamal owes you Rs 2,200.00',
        action: { type: 'person', personId: PERSON_IDS.kamal },
        rulable: false,
      },
      {
        id: 'b',
        label: 'Transfer from Sampath Savings',
        action: { type: 'transfer', toAccountId: ACCOUNT_IDS.sampath },
        rulable: true,
      },
      OTHER,
    ],
  }),
];
