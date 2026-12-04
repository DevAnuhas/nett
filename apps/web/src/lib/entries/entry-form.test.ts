import { describe, expect, it } from 'vitest';
import type { MoneyPlaceOption } from '@/lib/data/types';
import { addedMessage, defaultPlaceId, entryPlaces, entryView } from './entry-form.ts';
import type { EntryChoices } from './entry-form.ts';

const CASH: MoneyPlaceOption = {
  id: 'cash',
  name: 'Cash',
  systemRole: 'cash_wallet',
  kind: 'cash',
  currency: 'LKR',
};
const BANK: MoneyPlaceOption = { id: 'bank', name: 'Sampath Savings', kind: 'bank', currency: 'LKR' };
const CARD: MoneyPlaceOption = { id: 'card', name: 'ComBank Card', kind: 'credit_card', currency: 'LKR' };
const WALLET: MoneyPlaceOption = { id: 'usd', name: 'PayPal', kind: 'wallet', currency: 'USD' };
const FUND: MoneyPlaceOption = { id: 'fund', name: 'Money market', kind: 'investment', currency: 'LKR' };
const ACCOUNTS = [BANK, CARD, CASH, FUND, WALLET];
const AMA = { id: 'ama', name: 'Ama' };
const TODAY = '2026-12-04';

function choices(overrides: Partial<EntryChoices> = {}): EntryChoices {
  return {
    direction: 'out',
    text: '850 lunch',
    placeId: null,
    categoryId: null,
    incomeId: null,
    date: TODAY,
    personId: null,
    splitHalf: false,
    projectId: null,
    ...overrides,
  };
}

function view(overrides: Partial<EntryChoices> = {}) {
  return entryView(choices(overrides), { accounts: ACCOUNTS, people: [AMA], today: TODAY });
}

describe('entryPlaces', () => {
  it('offers cash, banks, cards and wallets for a spend, never an investment', () => {
    expect(entryPlaces('out', ACCOUNTS).map((p) => p.id)).toStrictEqual(['bank', 'card', 'cash', 'usd']);
  });

  it('offers banks, cash and wallets for money in, never a card', () => {
    expect(entryPlaces('in', ACCOUNTS).map((p) => p.id)).toStrictEqual(['bank', 'cash', 'usd']);
  });

  it('starts a spend on the cash wallet and leaves money in to be picked', () => {
    expect(defaultPlaceId('out', entryPlaces('out', ACCOUNTS))).toBe('cash');
    expect(defaultPlaceId('in', entryPlaces('in', ACCOUNTS))).toBeNull();
    expect(defaultPlaceId('out', [BANK])).toBeNull();
  });
});

describe('entryView: a spend', () => {
  it('sends a cash spend, asked about later, on the day shown', () => {
    expect(view()).toMatchObject({
      label: 'Add Rs 850.00 spend',
      problem: null,
      input: {
        amount: { minor: 85_000, currency: 'LKR' },
        direction: 'out',
        description: 'lunch',
        date: TODAY,
        accountId: 'cash',
      },
    });
    expect(view().input).not.toHaveProperty('categoryId');
  });

  it('files it under the chosen category and project', () => {
    expect(view({ categoryId: 'food', projectId: 'trip' }).input).toMatchObject({
      categoryId: 'food',
      projectId: 'trip',
    });
  });

  it('says "Add spend" and nothing else until an amount is typed', () => {
    expect(view({ text: 'lunch' })).toMatchObject({ label: 'Add spend', problem: null, input: null });
  });

  it('saves an amount with no words as "Payment"', () => {
    expect(view({ text: '850' }).input).toMatchObject({ description: 'Payment' });
  });

  it('reads the amount in the chosen place’s currency', () => {
    expect(view({ placeId: 'usd', text: '12.50 hosting' })).toMatchObject({
      currency: 'USD',
      label: 'Add $12.50 spend',
      input: { amount: { minor: 1250, currency: 'USD' }, accountId: 'usd' },
    });
  });

  it('refuses a place a spend cannot come from and falls back to cash', () => {
    expect(view({ placeId: 'fund' }).input).toMatchObject({ accountId: 'cash' });
  });

  it('sends no date when none was picked, so the server’s today decides', () => {
    expect(view({ date: null }).input).not.toHaveProperty('date');
    expect(view({ date: null }).problem).toBeNull();
  });

  it('refuses a day after today', () => {
    expect(view({ date: '2026-12-05' })).toMatchObject({
      problem: "The date can't be in the future.",
      input: null,
    });
  });

  it('refuses a description longer than the server keeps', () => {
    expect(view({ text: `850 ${'a'.repeat(201)}` }).problem).toBe(
      'Keep the description under 200 characters.',
    );
  });
});

describe('entryView: a person', () => {
  it('lets the person owe all of it, with no category asked', () => {
    expect(view({ personId: 'ama', categoryId: 'food' })).toMatchObject({
      asksCategory: false,
      personLine: 'Ama owes you all of it.',
      input: { personId: 'ama' },
    });
    expect(view({ personId: 'ama', categoryId: 'food' }).input).not.toHaveProperty('categoryId');
  });

  it('splits it in half when you each pay half, your share under its category', () => {
    expect(view({ personId: 'ama', splitHalf: true, categoryId: 'food' })).toMatchObject({
      asksCategory: true,
      categoryLabel: 'Your share',
      personLine: 'You and Ama each pay half.',
      input: { split: { categoryId: 'food', myWeight: 1, shares: [{ personId: 'ama', weight: 1 }] } },
    });
  });

  it('needs a category for your share before it can split', () => {
    expect(view({ personId: 'ama', splitHalf: true })).toMatchObject({
      problem: 'Pick a category for your share.',
      input: null,
    });
  });

  it('ignores the half switch without a person', () => {
    expect(view({ splitHalf: true, categoryId: 'food' }).input).toMatchObject({ categoryId: 'food' });
  });
});

describe('entryView: money in', () => {
  it('waits for the place the money went into', () => {
    expect(view({ direction: 'in', text: '2000 refund' })).toMatchObject({
      label: 'Add Rs 2,000.00 money in',
      asksCategory: false,
      asksIncome: true,
      problem: 'Pick where the money went in.',
      input: null,
    });
  });

  it('files it under the chosen source, or asks later', () => {
    expect(view({ direction: 'in', placeId: 'bank', incomeId: 'salary' }).input).toMatchObject({
      direction: 'in',
      accountId: 'bank',
      incomeAccountId: 'salary',
    });
    expect(view({ direction: 'in', placeId: 'bank' }).input).not.toHaveProperty('incomeAccountId');
  });

  it('records a person paying you back instead of a source', () => {
    expect(view({ direction: 'in', placeId: 'bank', personId: 'ama', incomeId: 'salary' })).toMatchObject({
      asksIncome: false,
      personLine: 'Ama paid you back.',
      input: { personId: 'ama' },
    });
  });

  it('saves an amount with no words as "Money in"', () => {
    expect(view({ direction: 'in', placeId: 'bank', text: '2000' }).input).toMatchObject({
      description: 'Money in',
    });
  });

  it('never takes money in on a card, even one chosen for a spend', () => {
    expect(view({ direction: 'in', placeId: 'card' }).problem).toBe('Pick where the money went in.');
  });
});

describe('addedMessage', () => {
  it('names the amount and what it was for', () => {
    expect(addedMessage({ minor: 85_000, currency: 'LKR' }, 'lunch')).toBe('Added Rs 850.00, lunch');
  });

  it('leaves out a description that was never typed', () => {
    expect(addedMessage({ minor: 85_000, currency: 'LKR' }, '  ')).toBe('Added Rs 850.00');
  });
});
