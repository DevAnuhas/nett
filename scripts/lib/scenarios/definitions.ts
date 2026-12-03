/** The scenarios: which slice of which story, which files, and how the engine should replay them. */
import type { Minor } from '../../../packages/core/src/types.ts';
import { FIXED_CALENDAR } from './calendar.ts';
import type { StoryCalendar } from './calendar.ts';
import type { Bank, ReplayStep } from './model.ts';

export type StoryName = 'two-bank' | 'demo' | 'history';

export interface StatementSlice {
  file: string;
  bank: Bank;
  from: string; // first transaction date included (also the Sampath statement period start)
  to: string;
  /** Sampath 'Generated Date' (owner-local 'YYYY-MM-DD HH:MM:SS'). */
  generatedAt?: string;
  /** Print one running balance wrong on purpose (row by 0-based seq). */
  corrupt?: { seq: number; deltaMinor: Minor };
}

export interface ScenarioDef {
  name: string;
  title: string;
  description: string;
  story: StoryName;
  statements: StatementSlice[];
  sms: { from: string; to: string } | null;
  /** Scenarios replayed earlier on the same ledger (their answers count as "earlier answers"). */
  continuesFrom: string[];
  replay: ReplayStep[];
  /** Imports the engine must hold instead of applying. */
  held: { file: string; reason: 'self_check_failed' | 'opening_mismatch'; after: ReplayStep[] }[];
  notes: string[];
  /** Assert the grouped review queue after the replay (expected.json questionGroups). */
  groups?: true;
}

const TWO_BANK_REPLAY: ReplayStep[] = [
  { sms: 'sms.json' },
  { statement: 'combank.csv' },
  { statement: 'sampath.xlsx' },
];

export const SCENARIOS: readonly ScenarioDef[] = [
  {
    name: 'two-bank-nov-2026',
    title: 'Two banks, November 2026',
    description:
      'ComBank + Sampath for 1-30 Nov 2026: salary, an own transfer with its CEFT fee, card purchases with and without SMS, a USD purchase, ATM withdrawals (separate fee row and folded fee), PayPal auth-and-reverse, a PayPal-funded purchase, a refund, the shared phone bill, an unclear bare-payee transfer, a repayment, interest and tax, a decline retried on the other card, a cancelled authorisation, a never-posted purchase and an OTP.',
    story: 'two-bank',
    statements: [
      { file: 'combank.csv', bank: 'combank', from: '2026-11-01', to: '2026-11-30' },
      {
        file: 'sampath.xlsx',
        bank: 'sampath',
        from: '2026-11-01',
        to: '2026-11-30',
        generatedAt: '2026-12-01 09:12:44',
      },
    ],
    sms: { from: '2026-11-01', to: '2026-11-30' },
    continuesFrom: [],
    replay: TWO_BANK_REPLAY,
    held: [],
    notes: [
      'The SAMPLE CAFE purchase of 29 Nov (Rs 990.00) posts on 1 Dec: it is pending at the end of this scenario and is matched by two-bank-dec-2026.',
      'The ComBank balance on 24 Nov is Rs 1,103.35, below the declined Rs 1,250.00 ("insufficient funds"); the same order succeeds on the Sampath card four minutes later.',
    ],
  },
  {
    name: 'two-bank-dec-2026',
    title: 'Two banks, December 2026',
    description:
      'Continues two-bank-nov-2026 on the same ledger (openings equal the November closings): salary, K PERERA again (a November rule must file it), the shared phone bill again (template), a merchant reversal (PUR REV), a cash deposit, an own-bank ATM withdrawal with the digital receipt link, and everyday purchases with SMS.',
    story: 'two-bank',
    statements: [
      { file: 'combank.csv', bank: 'combank', from: '2026-12-01', to: '2026-12-31' },
      {
        file: 'sampath.xlsx',
        bank: 'sampath',
        from: '2026-12-01',
        to: '2026-12-31',
        generatedAt: '2027-01-01 10:02:15',
      },
    ],
    sms: { from: '2026-12-01', to: '2026-12-31' },
    continuesFrom: ['two-bank-nov-2026'],
    replay: TWO_BANK_REPLAY,
    held: [],
    notes: [
      'Replay two-bank-nov-2026 first. questionsWithEarlierAnswers assumes every November question was answered with its `answer` and saved as a rule (the phone bill as a shared-bill template).',
    ],
  },
  {
    name: 'broken-row-nov-2026',
    title: 'Held import: one running balance off by Rs 50.00',
    description:
      'The ComBank November statement of two-bank-nov-2026 with exactly one printed running balance 50.00 higher than it should be. Importing it must be held (self_check_failed) and nothing applied.',
    story: 'two-bank',
    statements: [
      {
        file: 'combank.csv',
        bank: 'combank',
        from: '2026-11-01',
        to: '2026-11-30',
        corrupt: { seq: 6, deltaMinor: 5000 },
      },
    ],
    sms: null,
    continuesFrom: [],
    replay: [{ statement: 'combank.csv' }],
    held: [{ file: 'combank.csv', reason: 'self_check_failed', after: [] }],
    notes: ['Every other printed balance, the header totals and the closing balance are correct.'],
  },
  {
    name: 'gap-jan-2027',
    title: 'Held import: missing December statement',
    description:
      'A ComBank January 2027 statement whose opening is the end of December. Importing November and then January (without December) must be held as an opening mismatch.',
    story: 'two-bank',
    statements: [{ file: 'combank.csv', bank: 'combank', from: '2027-01-01', to: '2027-01-31' }],
    sms: null,
    continuesFrom: [],
    replay: [{ statement: '../two-bank-nov-2026/combank.csv' }, { statement: 'combank.csv' }],
    held: [
      {
        file: 'combank.csv',
        reason: 'opening_mismatch',
        after: [{ statement: '../two-bank-nov-2026/combank.csv' }],
      },
    ],
    notes: ['Importing December (two-bank-dec-2026/combank.csv) in between makes January reconcile.'],
  },
  {
    name: 'history-aug-nov-2026',
    title: 'Four months of history in one import',
    description:
      'One ComBank CSV for 1 Aug - 30 Nov 2026 with 40 card purchases and no SMS, imported at once with no rules yet: five merchants that come back again and again (12, 9, 7, 6 and 4 purchases) and two one-off purchases. The review queue shows five groups, one answer each, and two single questions.',
    story: 'history',
    statements: [{ file: 'combank.csv', bank: 'combank', from: '2026-08-01', to: '2026-11-30' }],
    sms: null,
    continuesFrom: [],
    replay: [{ statement: 'combank.csv' }],
    held: [],
    notes: [
      'Imported on or after 10 Dec 2026 (the DB tests import on 1 Feb 2027), every purchase is more than 14 days old, so none of its questions sends an instant push.',
      "Answering each group with its purchases' `answer` (expected.json `questions`) files every purchase in it and saves one rule; only the two singles stay open.",
    ],
    groups: true,
  },
  demoDefinition(FIXED_CALENDAR),
];

/**
 * The demo scenario on a calendar: statement periods, the Sampath generation stamp and the SMS
 * window move with the story. File names keep the story's labels (they only order the replay).
 */
export function demoDefinition(c: StoryCalendar): ScenarioDef {
  return {
    name: 'demo-3-months',
    title: 'Demo workspace, September - November 2026',
    description:
      'Three months of everyday life for the demo workspace: groceries, eating out, ride-hailing, utilities, the shared phone bill, USD subscriptions, a vehicle sale, a fixed deposit, monthly money-market purchases, a home renovation project, cash from ATMs, a loan to a friend and repayments. ComBank exports one CSV per month; Sampath one XLSX for the quarter.',
    story: 'demo',
    statements: [
      { file: 'combank-2026-09.csv', bank: 'combank', from: c.d('2026-09-01'), to: c.d('2026-09-30') },
      { file: 'combank-2026-10.csv', bank: 'combank', from: c.d('2026-10-01'), to: c.d('2026-10-31') },
      { file: 'combank-2026-11.csv', bank: 'combank', from: c.d('2026-11-01'), to: c.d('2026-11-30') },
      {
        file: 'sampath.xlsx',
        bank: 'sampath',
        from: c.d('2026-09-01'),
        to: c.d('2026-11-30'),
        generatedAt: `${c.d('2026-12-01')} 08:45:10`,
      },
    ],
    sms: { from: c.d('2026-09-01'), to: c.d('2026-11-30') },
    continuesFrom: [],
    replay: [
      { sms: 'sms.json' },
      { statement: 'combank-2026-09.csv' },
      { statement: 'combank-2026-10.csv' },
      { statement: 'combank-2026-11.csv' },
      { statement: 'sampath.xlsx' },
    ],
    held: [],
    notes: [
      'The demo seed can replay these files and apply the `answer` of each question it wants filed (saving rules); questions it leaves unanswered stay in the review queue.',
    ],
  };
}
