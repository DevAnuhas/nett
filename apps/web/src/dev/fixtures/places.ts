/** Places (accounts) and the "something else" picker lists. Synthetic only. */
import type { AccountSummary } from '@nett/server/contracts.ts';
import type { PickerData } from '@/lib/data/types';
import { ACCOUNT_IDS, CATEGORY_IDS, PERSON_IDS, lkr } from './common';

function account(
  partial: Pick<AccountSummary, 'id' | 'kind' | 'name' | 'balances'> & Partial<AccountSummary>,
): AccountSummary {
  return {
    currency: 'LKR',
    bankCode: null,
    numberMasked: null,
    systemRole: null,
    isSpendable: true,
    icon: null,
    archived: false,
    verification: null,
    lastCountedOn: null,
    valueAsOf: null,
    ...partial,
  };
}

export const accounts: AccountSummary[] = [
  account({
    id: ACCOUNT_IDS.combank,
    kind: 'bank',
    name: 'ComBank Everyday',
    bankCode: 'combank',
    numberMasked: '••4417',
    balances: [lkr('42,180.50')],
    verification: {
      verifiedAsOf: '2026-11-30',
      verifiedBalance: lkr('44,530.50'),
      pendingCount: 3,
      estimatedSince: '2026-12-01',
      balanceKnown: true,
    },
  }),
  account({
    id: ACCOUNT_IDS.sampath,
    kind: 'bank',
    name: 'Sampath Savings',
    bankCode: 'sampath',
    numberMasked: '••0932',
    balances: [lkr('99,850.00')],
    verification: {
      verifiedAsOf: '2026-11-30',
      verifiedBalance: lkr('99,850.00'),
      pendingCount: 0,
      estimatedSince: null,
      balanceKnown: true,
    },
  }),
  account({
    id: ACCOUNT_IDS.card,
    kind: 'credit_card',
    name: 'ComBank Credit Card',
    bankCode: 'combank',
    numberMasked: '••4821',
    isSpendable: false,
    balances: [lkr('-12,400.00')],
    verification: {
      verifiedAsOf: null,
      verifiedBalance: null,
      pendingCount: 2,
      estimatedSince: '2026-11-24',
      // Known only from SMS (UX review B1): its figure is movement since 24 Nov, not a balance.
      balanceKnown: false,
    },
  }),
  account({
    id: ACCOUNT_IDS.cash,
    kind: 'cash',
    name: 'Cash',
    systemRole: 'cash_wallet',
    balances: [lkr('3,250.00')],
    lastCountedOn: '2026-11-29',
  }),
  // Investment places: their ledger balance is what went in (cost); holdings value them (plan.ts).
  account({
    id: ACCOUNT_IDS.mmf,
    kind: 'investment',
    name: 'Sample Money Market Fund',
    isSpendable: false,
    balances: [lkr('300,000.00')],
    // The latest price is 12 days old: its chip is amber (stale).
    valueAsOf: '2026-11-20',
  }),
  account({
    id: ACCOUNT_IDS.fd,
    kind: 'investment',
    name: 'Sampath fixed deposit',
    isSpendable: false,
    balances: [lkr('200,000.00')],
  }),
];

/** The production demo's places (platform/demo.ts): two banks, cash, an MMF and a fixed deposit. */
export const demoAccounts: AccountSummary[] = accounts.filter((a) => a.id !== ACCOUNT_IDS.card);

export const pickerData: PickerData = {
  categories: [
    { id: CATEGORY_IDS.groceries, name: 'Groceries' },
    { id: CATEGORY_IDS.eatingOut, name: 'Eating out' },
    { id: CATEGORY_IDS.transport, name: 'Transport' },
    { id: CATEGORY_IDS.phone, name: 'Phone & internet' },
    { id: CATEGORY_IDS.subscriptions, name: 'Subscriptions' },
    { id: CATEGORY_IDS.health, name: 'Health' },
    { id: CATEGORY_IDS.shopping, name: 'Shopping' },
    { id: CATEGORY_IDS.rent, name: 'Rent' },
  ],
  incomeSources: [{ id: CATEGORY_IDS.salary, name: 'Salary' }],
  people: [
    { id: PERSON_IDS.ama, name: 'Ama' },
    { id: PERSON_IDS.kamal, name: 'Kamal' },
    { id: PERSON_IDS.nimal, name: 'Nimal' },
  ],
  accounts: [
    { id: ACCOUNT_IDS.combank, name: 'ComBank Everyday', kind: 'bank', currency: 'LKR' },
    { id: ACCOUNT_IDS.sampath, name: 'Sampath Savings', kind: 'bank', currency: 'LKR' },
    { id: ACCOUNT_IDS.card, name: 'ComBank Credit Card', kind: 'credit_card', currency: 'LKR' },
    { id: ACCOUNT_IDS.cash, name: 'Cash', systemRole: 'cash_wallet', kind: 'cash', currency: 'LKR' },
    { id: ACCOUNT_IDS.mmf, name: 'Sample Money Market Fund', kind: 'investment', currency: 'LKR' },
    { id: ACCOUNT_IDS.fd, name: 'Sampath fixed deposit', kind: 'investment', currency: 'LKR' },
  ],
};

/** A statement-backed bank account to copy in fixture mutations. */
export const sampleBankAccount: AccountSummary = account({
  id: ACCOUNT_IDS.combank,
  kind: 'bank',
  name: 'ComBank Everyday',
  bankCode: 'combank',
  numberMasked: '••4417',
  balances: [lkr('0.00')],
});
