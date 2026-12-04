/** Grouped questions (contracts §A): three merchants Nett has not learned yet. Synthetic only. */
import type { QuestionOption } from '@nett/core/types.ts';
import type { QuestionGroup, ReviewQueue } from '@nett/server/contracts.ts';
import { CATEGORY_IDS, lkr } from './common';
import { questions } from './questions';
import { fixtureTransaction } from './transactions';

const OTHER: QuestionOption = {
  id: 'other',
  label: 'Something else',
  action: { type: 'something_else' },
  rulable: false,
};

function categorize(id: string, label: string, categoryId: string, hint?: string): QuestionOption {
  return { id, label, hint, action: { type: 'categorize', categoryId }, rulable: true };
}

export const questionGroups: QuestionGroup[] = [
  {
    key: 'm:out:SAMPLE CAFE',
    label: 'SAMPLE CAFE',
    kind: 'categorize',
    count: 41,
    total: lkr('18,450.25'),
    firstDate: '2026-08-02',
    lastDate: '2026-12-02',
    options: [
      categorize('a', 'Eating out', CATEGORY_IDS.eatingOut, 'Like other cafés you visit'),
      categorize('b', 'Groceries', CATEGORY_IDS.groceries),
      categorize('c', 'Shopping', CATEGORY_IDS.shopping),
      OTHER,
    ],
    bestOptionId: 'a',
    representativeQuestionId: '0b3f1c2e-0005-4000-8000-0000000000a1',
    sample: [fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000002')],
  },
  {
    key: 'm:out:SAMPLE FILLING STATION',
    label: 'SAMPLE FILLING STATION',
    kind: 'categorize',
    count: 9,
    total: lkr('54,000.00'),
    firstDate: '2026-09-04',
    lastDate: '2026-11-27',
    options: [
      categorize('a', 'Transport', CATEGORY_IDS.transport, 'Fuel goes under Transport'),
      categorize('b', 'Shopping', CATEGORY_IDS.shopping),
      OTHER,
    ],
    bestOptionId: 'a',
    representativeQuestionId: '0b3f1c2e-0005-4000-8000-0000000000a2',
    sample: [],
  },
  {
    key: 'm:out:SAMPLE BOOK SHOP',
    label: 'SAMPLE BOOK SHOP',
    kind: 'categorize',
    count: 6,
    total: lkr('7,800.00'),
    firstDate: '2026-10-11',
    lastDate: '2026-11-22',
    options: [
      categorize('a', 'Shopping', CATEGORY_IDS.shopping),
      categorize('b', 'Subscriptions', CATEGORY_IDS.subscriptions),
      OTHER,
    ],
    bestOptionId: 'a',
    representativeQuestionId: '0b3f1c2e-0005-4000-8000-0000000000a3',
    sample: [],
  },
];

/** The grouped queue: merchants first, then every other question one by one. */
export const reviewQueue: ReviewQueue = {
  groups: questionGroups,
  singles: questions,
  progress: { taught: 12, total: 15 },
};

export const reviewQueueEmpty: ReviewQueue = { groups: [], singles: [], progress: null };
