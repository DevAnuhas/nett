/**
 * Four months of card spending on ComBank (8000000001, card #1234), 1 Aug - 30 Nov 2026, imported
 * at once as history: 40 purchases, no SMS (the phone was connected later) and no rules yet. Five
 * merchants come back again and again (12, 9, 7, 6 and 4 times) and two appear once, so the review
 * queue shows five groups and two singles (contracts-5 §A). Every merchant and number is invented.
 */
import type { QuestionAnswer } from '../model.ts';
import { purchase } from '../events.ts';
import { Timeline, minor } from '../timeline.ts';

interface Visits {
  name: string;
  dates: readonly string[];
  /** Amounts, used in turn. */
  amounts: readonly string[];
  answer: QuestionAnswer;
}

const category = (name: string): QuestionAnswer => ({ type: 'categorize', category: name });

/** The five merchants that group, and the two one-off purchases. */
export const HISTORY_VISITS: readonly Visits[] = [
  {
    name: 'SAMPLE BAKEHOUSE',
    dates: [
      '2026-08-02',
      '2026-08-11',
      '2026-08-20',
      '2026-08-29',
      '2026-09-07',
      '2026-09-16',
      '2026-09-25',
      '2026-10-04',
      '2026-10-13',
      '2026-10-22',
      '2026-10-31',
      '2026-11-09',
    ],
    amounts: ['640.00', '780.00', '1,150.00', '520.00'],
    answer: category('Eating out'),
  },
  {
    name: 'SAMPLE FILLING STATION',
    dates: [
      '2026-08-05',
      '2026-08-19',
      '2026-09-02',
      '2026-09-16',
      '2026-09-30',
      '2026-10-14',
      '2026-10-28',
      '2026-11-11',
      '2026-11-25',
    ],
    amounts: ['6,500.00', '7,200.00', '5,800.00'],
    answer: category('Transport'),
  },
  {
    name: 'SAMPLE HARDWARE',
    dates: ['2026-08-09', '2026-08-30', '2026-09-12', '2026-09-27', '2026-10-10', '2026-10-24', '2026-11-15'],
    amounts: ['3,450.00', '12,800.00', '2,150.00', '8,900.00'],
    answer: category('Household'),
  },
  {
    name: 'SAMPLE BOOK SHOP',
    dates: ['2026-08-14', '2026-09-05', '2026-09-21', '2026-10-08', '2026-10-26', '2026-11-19'],
    amounts: ['2,400.00', '1,850.00', '3,100.00'],
    answer: category('Shopping'),
  },
  {
    name: 'SAMPLE GYM',
    dates: ['2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'],
    amounts: ['6,500.00'],
    answer: category('Health'),
  },
  {
    name: 'SAMPLE FLORIST',
    dates: ['2026-09-10'],
    amounts: ['4,750.00'],
    answer: category('Gifts & giving'),
  },
  { name: 'SAMPLE OPTICIANS', dates: ['2026-10-18'], amounts: ['18,500.00'], answer: category('Health') },
];

export function historyStory(): Timeline {
  const t = new Timeline('history', { combank: minor('500,000.00'), sampath: 0 });
  const visits = HISTORY_VISITS.flatMap((v) =>
    v.dates.map((date, i) => ({ ...v, date, amount: v.amounts[i % v.amounts.length] ?? '0.00' })),
  ).toSorted((a, b) => (a.date === b.date ? a.name.localeCompare(b.name) : a.date.localeCompare(b.date)));
  for (const v of visits) {
    purchase(t, {
      bank: 'combank',
      at: { date: v.date, time: '12:30:00' },
      name: v.name,
      amount: v.amount,
      smsDelay: null,
      posts: { date: v.date, valueDate: v.date },
      answer: v.answer,
    });
  }
  if (t.rows.length !== 40) throw new Error(`history story: ${t.rows.length} rows, expected 40`);
  return t;
}
