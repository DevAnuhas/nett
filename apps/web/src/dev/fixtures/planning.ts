/** Safe to spend and cycle spending. Synthetic only. */
import { sumMoney } from '@nett/core/money.ts';
import type { SafeToSpend, SpendingReport } from '@nett/server/contracts.ts';
import { CATEGORY_IDS, FIXTURE_TODAY, lkr } from './common';

export const safeToSpend: SafeToSpend = {
  today: lkr('1,440.84'),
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
  explanation: 'Rs 52,689.50 is left for the 23 days until payday, after savings and bills.',
};

export const safeToSpendOver: SafeToSpend = {
  ...safeToSpend,
  today: lkr('0.00'),
  overBy: lkr('1,160.00'),
  explanation: 'You spent Rs 1,160.00 more than today’s share. Tomorrow’s number absorbs it.',
};

export const safeToSpendProvisional: SafeToSpend = {
  today: lkr('4,842.68'),
  overBy: null,
  cycle: null,
  provisional: true,
  spendableBalance: lkr('145,280.50'),
  explanation: 'No payday seen yet, so this is your spendable balance spread over 30 days.',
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
  explanation: 'Add an account and Nett works out what you can spend each day.',
};

export const spendingEmpty: SpendingReport = {
  from: '2026-12-01',
  to: FIXTURE_TODAY,
  currency: 'LKR',
  total: lkr('0.00'),
  groups: [],
};
