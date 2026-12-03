/** Timeline transactions and details with evidence. Synthetic only. */
import { NettError } from '@nett/server';
import type { TransactionDetail, TransactionFilter, TransactionListItem } from '@nett/server/contracts.ts';
import {
  ACCOUNT_IDS,
  CARD,
  CASH,
  CATEGORY_IDS,
  COMBANK,
  FIXTURE_TODAY,
  PERSON_IDS,
  SAMPATH,
  lkr,
} from './common';

function txn(
  partial: Pick<TransactionListItem, 'id' | 'description' | 'amount' | 'purchaseDate'> &
    Partial<TransactionListItem>,
): TransactionListItem {
  return {
    kind: 'purchase',
    state: 'confirmed',
    source: 'statement',
    postedDate: partial.purchaseDate,
    occurredAt: null,
    merchant: null,
    account: COMBANK,
    counterpartLabel: 'Uncategorised',
    projectId: null,
    confidence: 100,
    hasOpenQuestion: false,
    original: null,
    ...partial,
  };
}

export const transactions: TransactionListItem[] = [
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000001',
    description: 'SAMPLE MARKET NUGEGODA',
    merchant: 'SAMPLE MARKET',
    amount: lkr('-2,450.00'),
    purchaseDate: '2026-12-01',
    postedDate: null,
    occurredAt: '2026-12-01T18:12:00+05:30',
    state: 'estimated',
    source: 'sms',
    counterpartLabel: 'Uncategorised',
    hasOpenQuestion: true,
    confidence: 0,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000002',
    description: 'SAMPLE CAFE',
    merchant: 'SAMPLE CAFE',
    amount: lkr('-850.00'),
    purchaseDate: FIXTURE_TODAY,
    postedDate: null,
    occurredAt: '2026-12-02T08:41:00+05:30',
    state: 'estimated',
    source: 'sms',
    counterpartLabel: 'Eating out',
    confidence: 80,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000003',
    description: 'EXAMPLEHOST.COM',
    merchant: 'EXAMPLEHOST.COM',
    amount: lkr('-1,211.00'),
    original: { minor: 350, currency: 'USD' },
    purchaseDate: '2026-12-01',
    postedDate: null,
    occurredAt: '2026-12-01T06:12:00+05:30',
    state: 'estimated',
    source: 'sms',
    counterpartLabel: 'Subscriptions',
    account: CARD,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000004',
    description: 'Lunch with Ama and Kamal',
    amount: lkr('-3,600.00'),
    purchaseDate: '2026-12-01',
    state: 'confirmed',
    source: 'manual',
    kind: 'shared_bill',
    counterpartLabel: 'Eating out, Ama and Kamal owe you',
    account: CASH,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000005',
    description: 'K PERERA',
    amount: lkr('-15,000.00'),
    purchaseDate: '2026-11-28',
    state: 'needs_review',
    counterpartLabel: 'Unidentified',
    hasOpenQuestion: true,
    confidence: 0,
    kind: 'transfer',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000006',
    description: 'SAMPLE FOOD DELIVERY',
    merchant: 'SAMPLE FOOD DELIVERY',
    amount: lkr('-1,250.00'),
    purchaseDate: '2026-11-21',
    postedDate: null,
    state: 'needs_review',
    source: 'sms',
    counterpartLabel: 'Eating out',
    hasOpenQuestion: true,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000007',
    description: 'SALARY NOVEMBER',
    amount: lkr('250,000.00'),
    purchaseDate: '2026-11-25',
    kind: 'income',
    counterpartLabel: 'Salary',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000008',
    description: 'Savings for November',
    amount: lkr('-50,000.00'),
    purchaseDate: '2026-11-25',
    kind: 'transfer',
    counterpartLabel: 'To Sampath Savings',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000009',
    description: 'Savings for November',
    amount: lkr('50,000.00'),
    purchaseDate: '2026-11-25',
    kind: 'transfer',
    counterpartLabel: 'From ComBank Everyday',
    account: SAMPATH,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000010',
    description: 'IB CEFT CHGS SAMPLE LANDLORD',
    amount: lkr('-25.00'),
    purchaseDate: '2026-11-26',
    kind: 'fee',
    counterpartLabel: 'Bank fees',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000011',
    description: 'ATM CITY OFFICE-1',
    amount: lkr('-5,030.00'),
    purchaseDate: '2026-11-26',
    kind: 'atm_withdrawal',
    counterpartLabel: 'Cash, Rs 30.00 fee',
    account: SAMPATH,
    hasOpenQuestion: true,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000012',
    description: 'SAMPLE SUPERMARKET',
    merchant: 'SAMPLE SUPERMARKET',
    amount: lkr('-6,780.25'),
    purchaseDate: '2026-11-30',
    postedDate: '2026-11-30',
    counterpartLabel: 'Groceries',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000013',
    description: 'SAMPLE TELCO PLC',
    merchant: 'SAMPLE TELCO',
    amount: lkr('-4,000.00'),
    purchaseDate: '2026-11-29',
    kind: 'shared_bill',
    counterpartLabel: 'Phone & internet, 3 people owe you',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000014',
    description: 'PUR REV SAMPLE SHOES',
    merchant: 'SAMPLE SHOES',
    amount: lkr('2,400.00'),
    purchaseDate: '2026-11-29',
    kind: 'refund',
    counterpartLabel: 'Shopping refund',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000015',
    description: 'SAMPLE FOOD DELIVERY',
    merchant: 'SAMPLE FOOD DELIVERY',
    amount: lkr('-1,250.00'),
    purchaseDate: '2026-11-28',
    state: 'void',
    source: 'sms',
    counterpartLabel: 'Cancelled authorisation',
    account: CARD,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000016',
    description: 'SAMPLE PHARMACY',
    merchant: 'SAMPLE PHARMACY',
    amount: lkr('-2,150.00'),
    purchaseDate: '2026-11-27',
    counterpartLabel: 'Health',
    account: CARD,
    state: 'estimated',
    source: 'sms',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000017',
    description: 'INTEREST',
    amount: lkr('312.40'),
    purchaseDate: '2026-11-30',
    kind: 'interest',
    counterpartLabel: 'Interest',
    account: SAMPATH,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000018',
    description: 'CREDIT TO A/C ••4417',
    amount: lkr('2,200.00'),
    purchaseDate: '2026-11-30',
    postedDate: null,
    occurredAt: '2026-11-30T19:22:00+05:30',
    state: 'estimated',
    source: 'sms',
    kind: 'income',
    counterpartLabel: 'Unidentified',
    hasOpenQuestion: true,
    confidence: 0,
  }),
  // The gap from the 29 Nov cash count: its title, category and place all say "Cash".
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000019',
    description: 'Cash, untracked',
    amount: lkr('-1,200.00'),
    purchaseDate: '2026-11-29',
    kind: 'cash_gap',
    source: 'manual',
    counterpartLabel: 'Cash, untracked',
    account: CASH,
  }),
  // Bare bank references (docs/bank-formats.md shapes): the rows show plain words, the sheet the text.
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000020',
    description: '100000000001:Int.Pd:03-11-2026 to 02-12-2026',
    amount: lkr('412.50'),
    purchaseDate: '2026-12-02',
    kind: 'interest',
    counterpartLabel: 'Interest',
    account: SAMPATH,
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000021',
    description: '100000000001',
    amount: lkr('-20,000.00'),
    purchaseDate: '2026-11-30',
    kind: 'transfer',
    counterpartLabel: 'To Sampath Savings',
  }),
  txn({
    id: '0b3f1c2e-0006-4000-8000-000000000022',
    description: 'IB CEFT CHGS 100000000001',
    amount: lkr('-25.00'),
    purchaseDate: '2026-11-30',
    kind: 'fee',
    counterpartLabel: 'Bank fees',
  }),
];

/** A fixture transaction by id; throws when the fixture set is inconsistent. */
export function fixtureTransaction(id: string): TransactionListItem {
  const found = transactions.find((item) => item.id === id);
  if (found === undefined) throw new Error(`no fixture transaction ${id}`);
  return found;
}

export const transactionDetails: Record<string, TransactionDetail> = {
  '0b3f1c2e-0006-4000-8000-000000000001': {
    ...fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000001'),
    lines: [
      {
        id: '0b3f1c2e-0008-4000-8000-000000000011',
        accountId: ACCOUNT_IDS.combank,
        accountName: 'ComBank Everyday',
        accountKind: 'bank',
        amount: lkr('-2,450.00'),
        memo: null,
        clearState: 'pending',
        clearedOn: null,
      },
      {
        id: '0b3f1c2e-0008-4000-8000-000000000012',
        accountId: CATEGORY_IDS.uncategorised,
        accountName: 'Uncategorised',
        accountKind: 'expense',
        amount: lkr('2,450.00'),
        memo: null,
        clearState: null,
        clearedOn: null,
      },
    ],
    evidence: [
      {
        id: '0b3f1c2e-0009-4000-8000-000000000010',
        role: 'sms',
        sms: {
          sender: 'COMBANK',
          text: 'Dear Cardholder, Purchase at SAMPLE MARKET NUGEGODA COLK for LKR 2,450.00 on 01/12/26 06:12 PM has been authorised on your debit card ending #1234.',
          receivedAt: '2026-12-01T18:13:04+05:30',
        },
        createdAt: '2026-12-01T18:13:05+05:30',
      },
    ],
    links: [],
    events: [],
    rule: null,
    reviewReason: null,
    voidReason: null,
    note: null,
    fxRatePpm: null,
    questionId: '0b3f1c2e-0005-4000-8000-000000000001',
  },
  '0b3f1c2e-0006-4000-8000-000000000012': {
    ...fixtureTransaction('0b3f1c2e-0006-4000-8000-000000000012'),
    lines: [
      {
        id: '0b3f1c2e-0008-4000-8000-000000000121',
        accountId: ACCOUNT_IDS.combank,
        accountName: 'ComBank Everyday',
        accountKind: 'bank',
        amount: lkr('-6,780.25'),
        memo: null,
        clearState: 'cleared',
        clearedOn: '2026-11-30',
      },
      {
        id: '0b3f1c2e-0008-4000-8000-000000000122',
        accountId: CATEGORY_IDS.groceries,
        accountName: 'Groceries',
        accountKind: 'expense',
        amount: lkr('6,780.25'),
        memo: null,
        clearState: null,
        clearedOn: null,
      },
    ],
    evidence: [
      {
        id: '0b3f1c2e-0009-4000-8000-000000000121',
        role: 'sms',
        sms: {
          sender: 'COMBANK',
          text: 'Dear Cardholder, Purchase at SAMPLE SUPERMARKET COLOMBO 05 LK for LKR 6,780.25 on 29/11/26 07:48 PM has been authorised on your debit card ending #1234.',
          receivedAt: '2026-11-29T19:49:10+05:30',
        },
        createdAt: '2026-11-29T19:49:11+05:30',
      },
      {
        id: '0b3f1c2e-0009-4000-8000-000000000122',
        role: 'statement_row',
        statementRow: {
          importId: '0b3f1c2e-0007-4000-8000-000000000001',
          fileName: 'combank-2026-11.csv',
          seq: 41,
          txnDate: '2026-11-30',
          valueDate: '2026-11-29',
          description: 'PURCHASE   SAMPLE SUPERMARKET',
          amount: lkr('-6,780.25'),
          balance: lkr('44,995.50'),
        },
        createdAt: '2026-12-02T09:02:00+05:30',
      },
      {
        id: '0b3f1c2e-0009-4000-8000-000000000123',
        role: 'receipt',
        photo: { url: '/dev/receipt.svg', mimeType: 'image/svg+xml' },
        note: 'Receipt read by your agent: 8 items.',
        createdAt: '2026-11-29T20:05:00+05:30',
      },
    ],
    links: [],
    events: [],
    rule: {
      id: '0b3f1c2e-000a-4000-8000-000000000001',
      summary: 'Merchant is SAMPLE SUPERMARKET → Groceries',
    },
    reviewReason: null,
    voidReason: null,
    note: null,
    fxRatePpm: null,
    questionId: null,
  },
};

const CATEGORY_NAMES: Record<string, string> = {
  [CATEGORY_IDS.groceries]: 'Groceries',
  [CATEGORY_IDS.eatingOut]: 'Eating out',
  [CATEGORY_IDS.transport]: 'Transport',
  [CATEGORY_IDS.phone]: 'Phone & internet',
  [CATEGORY_IDS.subscriptions]: 'Subscriptions',
  [CATEGORY_IDS.health]: 'Health',
  [CATEGORY_IDS.shopping]: 'Shopping',
  [CATEGORY_IDS.rent]: 'Rent',
};

const PERSON_NAMES: Record<string, string> = {
  [PERSON_IDS.ama]: 'Ama',
  [PERSON_IDS.kamal]: 'Kamal',
  [PERSON_IDS.nimal]: 'Nimal',
};

/** The server's TransactionFilter, applied to the fixture list (dev only). */
export function filterFixtureTransactions(
  items: readonly TransactionListItem[],
  filter: TransactionFilter,
): TransactionListItem[] {
  const search = filter.search?.toLowerCase() ?? '';
  const category = filter.categoryId === undefined ? undefined : CATEGORY_NAMES[filter.categoryId];
  const person = filter.personId === undefined ? undefined : PERSON_NAMES[filter.personId];
  return items
    .filter((t) => search === '' || `${t.description} ${t.merchant ?? ''}`.toLowerCase().includes(search))
    .filter((t) => filter.accountId === undefined || t.account?.id === filter.accountId)
    .filter((t) => category === undefined || t.counterpartLabel.startsWith(category))
    .filter(
      (t) => person === undefined || t.counterpartLabel.includes(person) || t.description.includes(person),
    )
    .filter((t) => filter.state === undefined || filter.state.includes(t.state))
    .filter((t) => filter.from === undefined || t.purchaseDate >= filter.from)
    .filter((t) => filter.to === undefined || t.purchaseDate <= filter.to)
    .toSorted((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
}

/** A plausible two-line detail for list items without a hand-written one (dev only). */
export function fixtureDetail(id: string): TransactionDetail {
  const known = transactionDetails[id];
  if (known !== undefined) return known;
  // An unknown id is "not found", as the real use-case says, not a generic failure (P16).
  if (!transactions.some((t) => t.id === id)) throw new NettError('not_found', 'no such fixture transaction');
  const item = fixtureTransaction(id);
  const money = item.account ?? CASH;
  return {
    ...item,
    lines: [
      {
        id: `${id}-a`,
        accountId: money.id,
        accountName: money.name,
        accountKind: money.id === CASH.id ? 'cash' : 'bank',
        amount: item.amount,
        memo: null,
        clearState: item.source === 'statement' ? 'cleared' : 'pending',
        clearedOn: item.source === 'statement' ? item.purchaseDate : null,
      },
      {
        id: `${id}-b`,
        accountId: `${id}-other`,
        accountName: item.counterpartLabel,
        accountKind: item.amount.minor > 0 ? 'income' : 'expense',
        amount: { minor: -item.amount.minor, currency: item.amount.currency },
        memo: null,
        clearState: null,
        clearedOn: null,
      },
    ],
    evidence: [],
    links: [],
    events: [],
    rule: null,
    reviewReason: item.state === 'needs_review' ? 'never_posted' : null,
    voidReason: item.state === 'void' ? 'Cancelled authorisation' : null,
    note: null,
    fxRatePpm: item.original === null ? null : 346_000_000,
    questionId: null,
  };
}
