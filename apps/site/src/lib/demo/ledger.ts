/**
 * The made-up ledger the website shows: the phone on Home and the cards under it. Synthetic, as
 * everything in this repo is: invented merchants, people and amounts, in integer minor units. The
 * two banks are real because Nett reads them; their balances are not anyone's.
 *
 * The numbers agree with each other the way Nett's do: what is left this cycle, over the days to
 * payday, is what is safe to spend today (ledger.test.ts checks it).
 */
import { monogram } from '@nett/core/institution-tile.ts';
import type { Money } from '@nett/core/types.ts';
import type { CategoryColor } from '@nett/tokens';

/**
 * What a row's mark shows, always on the tile: a real logo, a person's letters or the cash glyph
 * on the white plate, else a category's glyph on the category's colour.
 */
export type DemoMark =
  | { kind: 'logo'; file: string }
  | { kind: 'letters'; letters: string }
  | { kind: 'glyph'; icon: DemoIcon }
  | { kind: 'category'; color: CategoryColor; icon: DemoIcon };

/** The glyphs the demo uses, by what they stand for. components/ledger/row-mark.tsx draws them. */
export type DemoIcon = 'groceries' | 'eatingOut' | 'transport' | 'cash' | 'read' | 'write';

export interface DemoRow {
  id: string;
  mark: DemoMark;
  title: string;
  support: string;
  amount: Money;
  /** Money out: text colour, true minus. Money in: green, plus. A balance or a transfer: no sign. */
  kind: 'out' | 'in' | 'plain';
  /** Under the amount: the time, or the end of an account number. */
  amountSupport: string;
  /** A balance checked against the bank's statement, to this day. */
  verified?: boolean;
}

function lkr(minor: number): Money {
  return { minor, currency: 'LKR' };
}

/**
 * Safe to spend is an estimate, so it is in whole rupees, cut down, with no cents: what is left
 * this cycle, over the days to payday. Exact figures elsewhere keep their cents.
 */
export const SAFE_TO_SPEND = {
  greeting: 'Good evening, Ama',
  today: lkr(610_300),
  leftThisCycle: lkr(10_376_600),
  daysToPayday: 17,
  payday: '26 Dec',
  /** How far through the pay cycle today is, in hundredths: day 13 of 30. */
  cycleProgressPercent: 43,
  /** What today's figure would be after a Rs 850 spend: the preview before anything is written. */
  afterSpend: lkr(525_300),
} as const;

export const QUESTION = {
  amount: lkr(532_140),
  merchant: 'Sample Market',
  day: 'Sat 5 Dec',
  guess: { label: 'Groceries', reason: 'Looks like a supermarket' },
  others: ['Eating out', 'Transport'],
  somethingElse: 'Something else',
} as const;

export const ACCOUNTS_TOTAL = lkr(52_656_292);

export const ACCOUNTS: readonly DemoRow[] = [
  {
    id: 'combank',
    mark: { kind: 'logo', file: 'combank.png' },
    title: 'ComBank savings',
    support: 'Verified to 8 Dec',
    amount: lkr(30_632_327),
    kind: 'plain',
    amountSupport: '···· 0001',
    verified: true,
  },
  {
    id: 'sampath',
    mark: { kind: 'logo', file: 'sampath.png' },
    title: 'Sampath savings',
    support: 'Verified to 8 Dec',
    amount: lkr(3_906_915),
    kind: 'plain',
    amountSupport: '···· 0001',
    verified: true,
  },
  {
    id: 'cash',
    mark: { kind: 'glyph', icon: 'cash' },
    title: 'Cash',
    support: 'Counted 6 Dec',
    amount: lkr(2_635_000),
    kind: 'plain',
    amountSupport: 'In your wallet',
  },
];

const TIMELINE_ROWS: readonly DemoRow[] = [
  {
    id: 'kottu',
    mark: { kind: 'category', color: 'orange', icon: 'eatingOut' },
    title: 'Sample Kottu Hut',
    support: 'Eating out · ComBank',
    amount: lkr(125_000),
    kind: 'out',
    amountSupport: '1:12 PM',
  },
  {
    id: 'rides',
    mark: { kind: 'category', color: 'blue', icon: 'transport' },
    title: 'Sample Rides',
    support: 'Transport · ComBank',
    amount: lkr(67_000),
    kind: 'out',
    amountSupport: '8:41 AM',
  },
  {
    id: 'nimal',
    mark: { kind: 'letters', letters: monogram('Nimal Fernando', null) },
    title: 'Nimal Fernando',
    support: 'Paid you back · Sampath',
    amount: lkr(500_000),
    kind: 'in',
    amountSupport: '6:05 PM',
  },
];

export const TIMELINE = { day: 'Today', date: 'Wed 9 Dec', spent: lkr(192_000), rows: TIMELINE_ROWS };
