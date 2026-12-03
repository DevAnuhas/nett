/** Shared fixture clock, ids and money helper. Synthetic only. */
import { parseAmount } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
/** Fixture clock: Wednesday 2 Dec 2026, 10:30 in Colombo. */
export const FIXTURE_NOW = '2026-12-02T10:30:00+05:30';
export const FIXTURE_TODAY = '2026-12-02';
export const FIXTURE_TIME_ZONE = 'Asia/Colombo';

export function lkr(amount: string): Money {
  return { minor: parseAmount(amount, 'LKR'), currency: 'LKR' };
}

export const ACCOUNT_IDS = {
  combank: '0b3f1c2e-0001-4000-8000-000000000001',
  sampath: '0b3f1c2e-0001-4000-8000-000000000002',
  card: '0b3f1c2e-0001-4000-8000-000000000003',
  cash: '0b3f1c2e-0001-4000-8000-000000000004',
  mmf: '0b3f1c2e-0001-4000-8000-000000000005',
  fd: '0b3f1c2e-0001-4000-8000-000000000006',
} as const;

export const CATEGORY_IDS = {
  groceries: '0b3f1c2e-0002-4000-8000-000000000001',
  eatingOut: '0b3f1c2e-0002-4000-8000-000000000002',
  transport: '0b3f1c2e-0002-4000-8000-000000000003',
  phone: '0b3f1c2e-0002-4000-8000-000000000004',
  subscriptions: '0b3f1c2e-0002-4000-8000-000000000005',
  health: '0b3f1c2e-0002-4000-8000-000000000006',
  shopping: '0b3f1c2e-0002-4000-8000-000000000007',
  rent: '0b3f1c2e-0002-4000-8000-000000000008',
  bankFees: '0b3f1c2e-0002-4000-8000-000000000009',
  salary: '0b3f1c2e-0002-4000-8000-000000000010',
  uncategorised: '0b3f1c2e-0002-4000-8000-000000000011',
} as const;

export const PERSON_IDS = {
  kamal: '0b3f1c2e-0003-4000-8000-000000000001',
  ama: '0b3f1c2e-0003-4000-8000-000000000002',
  nimal: '0b3f1c2e-0003-4000-8000-000000000003',
  ravi: '0b3f1c2e-0003-4000-8000-000000000004',
} as const;

/** { id, name } references as list items carry them. */
export const COMBANK = { id: ACCOUNT_IDS.combank, name: 'ComBank Everyday' };
export const SAMPATH = { id: ACCOUNT_IDS.sampath, name: 'Sampath Savings' };
export const CARD = { id: ACCOUNT_IDS.card, name: 'ComBank Credit Card' };
export const CASH = { id: ACCOUNT_IDS.cash, name: 'Cash' };
