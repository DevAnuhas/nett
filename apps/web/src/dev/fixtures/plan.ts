/** People, plan, goals, holdings and rules. Synthetic only. */
import type {
  GoalView,
  HoldingView,
  PersonBalance,
  PlanView,
  RuleView,
  SpendingReport,
} from '@nett/server/contracts.ts';
import { ACCOUNT_IDS, CATEGORY_IDS, FIXTURE_TODAY, PERSON_IDS, lkr } from './common';

export const people: PersonBalance[] = [
  { personId: PERSON_IDS.ama, name: 'Ama', balances: [lkr('1,200.00')], lastActivity: '2026-12-01' },
  { personId: PERSON_IDS.kamal, name: 'Kamal', balances: [lkr('2,200.00')], lastActivity: '2026-12-01' },
  { personId: PERSON_IDS.nimal, name: 'Nimal', balances: [lkr('-2,500.00')], lastActivity: '2026-11-22' },
  // All square: a settled person has no balances at all (S15: no Settle up for them).
  { personId: PERSON_IDS.ravi, name: 'Ravi', balances: [], lastActivity: '2026-10-30' },
];

const PROJECT_IDS = {
  roof: '0b3f1c2e-000b-4000-8000-000000000001',
  wedding: '0b3f1c2e-000b-4000-8000-000000000002',
} as const;
const HOLDING_IDS = {
  mmf: '0b3f1c2e-000c-4000-8000-000000000001',
  fd: '0b3f1c2e-000c-4000-8000-000000000002',
  car: '0b3f1c2e-000c-4000-8000-000000000003',
} as const;

/** A new owner (the 'empty' scenario): nothing planned yet (P16). */
export const planEmpty: PlanView = {
  savings: { mode: 'none', value: 0, fromAccountId: null, toAccountId: null },
  reserved: lkr('0.00'),
  defaultCycleDays: 30,
  incomeProfiles: [],
  caps: [],
  sharedBills: [],
  projects: [],
};

export const plan: PlanView = {
  savings: {
    mode: 'percent',
    value: 2000,
    fromAccountId: ACCOUNT_IDS.combank,
    toAccountId: ACCOUNT_IDS.sampath,
  },
  reserved: lkr('45,000.00'),
  defaultCycleDays: 30,
  incomeProfiles: [
    {
      accountId: CATEGORY_IDS.salary,
      name: 'Salary',
      isSalary: true,
      payerPattern: 'SAMPLE EMPLOYER',
      expected: lkr('250,000.00'),
      expectedDay: 25,
    },
  ],
  caps: [
    { categoryId: CATEGORY_IDS.groceries, name: 'Groceries', cap: lkr('25,000.00'), spent: lkr('18,420.00') },
    { categoryId: CATEGORY_IDS.eatingOut, name: 'Eating out', cap: lkr('8,000.00'), spent: lkr('9,860.00') },
  ],
  sharedBills: [
    {
      id: '0b3f1c2e-000d-4000-8000-000000000001',
      name: 'Home internet',
      matchPattern: 'SAMPLE TELCO',
      accountId: null,
      myCategoryId: CATEGORY_IDS.phone,
      myWeight: 1,
      shares: [
        { personId: PERSON_IDS.ama, weight: 1 },
        { personId: PERSON_IDS.kamal, weight: 1 },
        { personId: PERSON_IDS.nimal, weight: 1 },
      ],
      active: true,
      hitCount: 4,
    },
  ],
  projects: [
    {
      id: PROJECT_IDS.roof,
      name: 'Roof repair',
      status: 'active',
      budget: lkr('180,000.00'),
      spent: lkr('64,500.00'),
    },
    {
      id: PROJECT_IDS.wedding,
      name: 'Cousin’s wedding',
      status: 'active',
      budget: null,
      spent: lkr('22,750.00'),
    },
  ],
};

export const goals: GoalView[] = [
  {
    id: '0b3f1c2e-000e-4000-8000-000000000001',
    name: 'Land in Kandy',
    target: lkr('1,500,000.00'),
    fullPrice: lkr('6,000,000.00'),
    saved: lkr('412,300.00'),
    progressBps: 2748,
    monthlySavingRate: lkr('48,000.00'),
    projectedDate: '2028-11-30',
    targetDate: '2028-06-30',
    onTrack: false,
    explanation:
      'At Rs 48,000.00 a month you reach the 25% deposit in Nov 2028, five months after you hoped.',
    unitLabel: 'perch',
    unitPrice: lkr('400,000.00'),
    quantityMilli: 15_000,
    depositBps: 2500,
  },
  {
    id: '0b3f1c2e-000e-4000-8000-000000000002',
    name: 'Emergency fund',
    target: lkr('600,000.00'),
    fullPrice: lkr('600,000.00'),
    saved: lkr('455,000.00'),
    progressBps: 7583,
    monthlySavingRate: lkr('50,000.00'),
    projectedDate: '2027-03-31',
    targetDate: null,
    onTrack: null,
    explanation: 'At Rs 50,000.00 a month you reach it in Mar 2027.',
    unitLabel: null,
    unitPrice: null,
    quantityMilli: null,
    depositBps: null,
  },
];

export const holdings: HoldingView[] = [
  {
    id: HOLDING_IDS.mmf,
    accountId: ACCOUNT_IDS.mmf,
    kind: 'mmf',
    name: 'Sample Money Market Fund',
    value: lkr('312,840.17'),
    costBasis: lkr('300,000.00'),
    gain: lkr('12,840.17'),
    priceAsOf: '2026-11-20',
    priceStale: true,
    maturityDate: null,
    daysToMaturity: null,
    detail: '8,823.456789 units at Rs 35.4554 (20 Nov)',
  },
  {
    id: HOLDING_IDS.fd,
    accountId: ACCOUNT_IDS.fd,
    kind: 'fixed_deposit',
    name: 'Sampath fixed deposit',
    value: lkr('207,397.26'),
    costBasis: lkr('200,000.00'),
    gain: lkr('7,397.26'),
    priceAsOf: null,
    priceStale: false,
    maturityDate: '2027-01-15',
    daysToMaturity: 44,
    detail: 'Rs 200,000.00 at 9.00% a year, matures 15 Jan 2027',
  },
  {
    id: HOLDING_IDS.car,
    accountId: '0b3f1c2e-0001-4000-8000-000000000007',
    kind: 'manual_asset',
    name: 'Car',
    value: lkr('4,200,000.00'),
    costBasis: lkr('4,800,000.00'),
    gain: lkr('-600,000.00'),
    priceAsOf: '2026-10-01',
    priceStale: false,
    maturityDate: null,
    daysToMaturity: null,
    detail: 'Valued by you on 1 Oct',
  },
];

export const rules: RuleView[] = [
  {
    id: '0b3f1c2e-000a-4000-8000-000000000001',
    summary: 'Merchant is SAMPLE SUPERMARKET → Groceries',
    accountId: null,
    matchField: 'merchant',
    matchOp: 'equals',
    pattern: 'SAMPLE SUPERMARKET',
    direction: 'debit',
    action: { type: 'categorize', categoryId: CATEGORY_IDS.groceries },
    hitCount: 23,
    lastHitAt: '2026-11-30T09:02:00+05:30',
    active: true,
    createdVia: 'answer',
    createdAt: '2026-08-04T19:20:00+05:30',
    undoneAt: null,
  },
  {
    id: '0b3f1c2e-000a-4000-8000-000000000002',
    summary: 'Description contains "K PERERA" on ComBank Everyday → Rent',
    accountId: ACCOUNT_IDS.combank,
    matchField: 'description',
    matchOp: 'contains',
    pattern: 'K PERERA',
    direction: 'debit',
    action: { type: 'categorize', categoryId: CATEGORY_IDS.rent },
    hitCount: 4,
    lastHitAt: '2026-10-28T10:00:00+05:30',
    active: true,
    createdVia: 'agent',
    createdAt: '2026-08-29T08:15:00+05:30',
    undoneAt: null,
  },
  {
    id: '0b3f1c2e-000a-4000-8000-000000000003',
    summary: 'Merchant starts with SAMPLE CAFE → Eating out',
    accountId: null,
    matchField: 'merchant',
    matchOp: 'starts_with',
    pattern: 'SAMPLE CAFE',
    direction: 'debit',
    action: { type: 'categorize', categoryId: CATEGORY_IDS.eatingOut },
    hitCount: 0,
    lastHitAt: null,
    active: true,
    createdVia: 'manual',
    createdAt: '2026-11-30T21:10:00+05:30',
    undoneAt: null,
  },
  {
    id: '0b3f1c2e-000a-4000-8000-000000000004',
    summary: 'Merchant is SAMPLE BAKERY → Eating out',
    accountId: null,
    matchField: 'merchant',
    matchOp: 'equals',
    pattern: 'SAMPLE BAKERY',
    direction: 'debit',
    action: { type: 'categorize', categoryId: CATEGORY_IDS.eatingOut },
    hitCount: 2,
    lastHitAt: '2026-10-21T08:40:00+05:30',
    active: false,
    createdVia: 'answer',
    createdAt: '2026-09-14T18:00:00+05:30',
    undoneAt: '2026-10-30T12:15:00+05:30',
  },
];

export function spendingBy(
  groupBy: 'category' | 'merchant' | 'project',
  base: SpendingReport,
): SpendingReport {
  if (groupBy === 'category') return base;
  if (groupBy === 'project') {
    return {
      ...base,
      total: lkr('87,250.00'),
      groups: [
        {
          key: PROJECT_IDS.roof,
          label: 'Roof repair',
          total: lkr('64,500.00'),
          count: 6,
          cap: lkr('180,000.00'),
          capUsedBps: 3583,
        },
        {
          key: PROJECT_IDS.wedding,
          label: 'Cousin’s wedding',
          total: lkr('22,750.00'),
          count: 3,
          cap: null,
          capUsedBps: null,
        },
      ],
    };
  }
  return {
    ...base,
    groups: [
      {
        key: 'SAMPLE SUPERMARKET',
        label: 'SAMPLE SUPERMARKET',
        total: lkr('14,320.25'),
        count: 4,
        cap: null,
        capUsedBps: null,
      },
      {
        key: 'SAMPLE MARKET',
        label: 'SAMPLE MARKET',
        total: lkr('9,640.00'),
        count: 5,
        cap: null,
        capUsedBps: null,
      },
      {
        key: 'SAMPLE FOOD DELIVERY',
        label: 'SAMPLE FOOD DELIVERY',
        total: lkr('6,250.00'),
        count: 5,
        cap: null,
        capUsedBps: null,
      },
      {
        key: 'SAMPLE TELCO',
        label: 'SAMPLE TELCO',
        total: lkr('4,000.00'),
        count: 1,
        cap: null,
        capUsedBps: null,
      },
      {
        key: 'SAMPLE CAFE',
        label: 'SAMPLE CAFE',
        total: lkr('3,610.00'),
        count: 6,
        cap: null,
        capUsedBps: null,
      },
    ],
  };
}

export const FIXTURE_PERIOD = { from: '2026-11-25', to: FIXTURE_TODAY } as const;
