import { describe, expect, it } from 'vitest';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { recordLabel, settledMessage, settleInput, settlePlaces } from './settle-form.ts';

const CASH: MoneyPlaceOption = {
  id: 'cash',
  name: 'Cash',
  systemRole: 'cash_wallet',
  kind: 'cash',
  currency: 'LKR',
};
const BANK: MoneyPlaceOption = { id: 'bank', name: 'Am Bank', kind: 'bank', currency: 'LKR' };
const CARD: MoneyPlaceOption = { id: 'card', name: 'Card', kind: 'credit_card', currency: 'LKR' };
const USD: MoneyPlaceOption = { id: 'usd', name: 'Dollar account', kind: 'bank', currency: 'USD' };
const FUND: MoneyPlaceOption = { id: 'fund', name: 'Money market', kind: 'investment', currency: 'LKR' };

describe('settlePlaces', () => {
  it('offers only places in the settled currency, the cash wallet first', () => {
    expect(settlePlaces([BANK, CARD, CASH, USD, FUND], 'LKR').map((p) => p.id)).toStrictEqual([
      'cash',
      'bank',
      'card',
    ]);
    expect(settlePlaces([BANK, CARD, CASH, USD, FUND], 'USD').map((p) => p.id)).toStrictEqual(['usd']);
  });

  it('never offers an investment place, which the server refuses', () => {
    expect(settlePlaces([FUND], 'LKR')).toStrictEqual([]);
  });
});

describe('recordLabel', () => {
  it('names the amount and who it came from or went to', () => {
    const amount = { minor: 200_000, currency: 'LKR' };
    expect(recordLabel('they_paid_me', amount, 'Ama')).toBe('Record Rs 2,000.00 from Ama');
    expect(recordLabel('i_paid_them', amount, 'Ama')).toBe('Record Rs 2,000.00 to Ama');
  });

  it('says "Record settlement" until an amount is typed', () => {
    expect(recordLabel('they_paid_me', null, 'Ama')).toBe('Record settlement');
  });
});

describe('settledMessage', () => {
  it('says plainly what was recorded', () => {
    const amount = { minor: 200_000, currency: 'LKR' };
    expect(settledMessage('they_paid_me', amount, 'Ama')).toBe('Ama paid you Rs 2,000.00');
    expect(settledMessage('i_paid_them', amount, 'Ama')).toBe('You paid Ama Rs 2,000.00');
  });
});

describe('settleInput', () => {
  const base = {
    personId: 'ama',
    direction: 'they_paid_me' as const,
    minor: 200_000,
    currency: 'LKR',
    accountId: 'cash',
    date: '2026-12-03',
    note: '',
  };

  it('sends the day chosen and leaves an empty note out', () => {
    expect(settleInput(base, '2026-12-04')).toStrictEqual({
      personId: 'ama',
      direction: 'they_paid_me',
      amount: { minor: 200_000, currency: 'LKR' },
      accountId: 'cash',
      date: '2026-12-03',
    });
  });

  it('sends no date when none was picked, so the server’s today decides', () => {
    expect(settleInput({ ...base, date: null }, '2026-12-04')).not.toHaveProperty('date');
  });

  it('sends a note trimmed', () => {
    expect(settleInput({ ...base, note: '  lunch money ' }, '2026-12-04')).toMatchObject({
      note: 'lunch money',
    });
  });

  it('sends nothing without an amount, a place, or with a day after today', () => {
    expect(settleInput({ ...base, minor: null }, '2026-12-04')).toBeNull();
    expect(settleInput({ ...base, minor: 0 }, '2026-12-04')).toBeNull();
    expect(settleInput({ ...base, accountId: null }, '2026-12-04')).toBeNull();
    expect(settleInput({ ...base, date: '2026-12-05' }, '2026-12-04')).toBeNull();
  });
});
