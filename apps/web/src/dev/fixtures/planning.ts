/** Safe to spend and cycle spending. Synthetic only. */
import { sumMoney } from '@nett/core/money.ts';
import type { SafeToSpend, SpendingReport } from '@nett/server/contracts.ts';
import { CATEGORY_IDS, FIXTURE_TODAY, lkr } from './common';

export const safeToSpend: SafeToSpend = {
  today: lkr('1,440.00'),
  overBy: null,
  cycle: {
    id: '0b3f1c2e-0004-4000-8000-000000000001',
    startsOn: '2026-11-25',
    endsOn: '2026-12-24',
    daysLeft: 23,
    income: lkr('250,000.00'),
    savings: { proposed: lkr('50,000.00'), status: 'confirmed' },
    reserved: lkr('45,000.00'),
    spentPersonal: lkr('103,160.50'),
    spentToday: lkr('850.00'),
    remaining: lkr('51,839.50'),
  },
  provisional: false,
  spendableBalance: lkr('145,280.50'),
  explanation:
    'Rs 2,290 a day until 24 Dec: Rs 52,689.50 left after savings, set-asides and Rs 4,500.00 of bills, over 23 days.',
  state: 'normal',
  upcomingBills: lkr('4,500.00'),
};

export const safeToSpendOver: SafeToSpend = {
  ...safeToSpend,
  today: lkr('0.00'),
  overBy: lkr('1,160.00'),
  explanation: 'You are Rs 1,160.00 over today’s Rs 2,290; the rest of the cycle shrinks to cover it.',
  state: 'over_today',
};

const NO_PAYDAY_LINE =
  'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.';

/** Accounts set up, no payday seen yet: no number (D-129). */
export const safeToSpendNoPayday: SafeToSpend = {
  today: lkr('0.00'),
  overBy: null,
  cycle: null,
  provisional: true,
  spendableBalance: lkr('145,280.50'),
  explanation: NO_PAYDAY_LINE,
  state: 'no_payday',
  upcomingBills: lkr('0.00'),
};

const spendingGroups: SpendingReport['groups'] = [
  {
    key: CATEGORY_IDS.groceries,
    label: 'Groceries',
    total: lkr('18,420.00'),
    count: 9,
    cap: lkr('25,000.00'),
    capUsedBps: 7368,
  },
  {
    key: CATEGORY_IDS.shopping,
    label: 'Shopping',
    total: lkr('12,729.50'),
    count: 3,
    cap: null,
    capUsedBps: null,
  },
  {
    key: CATEGORY_IDS.eatingOut,
    label: 'Eating out',
    total: lkr('9,860.00'),
    count: 11,
    cap: lkr('8,000.00'),
    capUsedBps: 12_325,
  },
  {
    key: CATEGORY_IDS.transport,
    label: 'Transport',
    total: lkr('6,240.00'),
    count: 14,
    cap: null,
    capUsedBps: null,
  },
  {
    key: CATEGORY_IDS.phone,
    label: 'Phone & internet',
    total: lkr('4,000.00'),
    count: 1,
    cap: null,
    capUsedBps: null,
  },
  {
    key: CATEGORY_IDS.subscriptions,
    label: 'Subscriptions',
    total: lkr('3,211.00'),
    count: 3,
    cap: null,
    capUsedBps: null,
  },
  {
    key: CATEGORY_IDS.health,
    label: 'Health',
    total: lkr('2,150.00'),
    count: 1,
    cap: null,
    capUsedBps: null,
  },
];

export const spending: SpendingReport = {
  from: '2026-11-25',
  to: FIXTURE_TODAY,
  currency: 'LKR',
  total: sumMoney(
    spendingGroups.map((g) => g.total),
    'LKR',
  ),
  groups: spendingGroups,
};

/** A brand-new workspace: no accounts, no income, nothing spent. */
export const safeToSpendEmpty: SafeToSpend = {
  today: lkr('0.00'),
  overBy: null,
  cycle: null,
  provisional: true,
  spendableBalance: lkr('0.00'),
  explanation:
    'Add the account your pay lands in: once Nett sees a payday, it shares that pay, less bills and savings, over the days to the next one.',
  state: 'no_payday',
  upcomingBills: lkr('0.00'),
};

export const spendingEmpty: SpendingReport = {
  from: '2026-12-01',
  to: FIXTURE_TODAY,
  currency: 'LKR',
  total: lkr('0.00'),
  groups: [],
};
