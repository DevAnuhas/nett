import { describe, expect, it } from 'vitest';
import { accountInput } from './account-input';

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const BASE = {
  bankCode: 'combank',
  name: 'ComBank Everyday',
  cardLast4: '',
  accountNumber: '',
  startingBalance: '',
};

describe('accountInput', () => {
  it('builds a bank account with its card ending and account number', () => {
    expect(
      accountInput(
        form({ ...BASE, cardLast4: '4417', accountNumber: '8001 2345 6789', startingBalance: '4218050' }),
        'bank',
      ),
    ).toStrictEqual({
      ok: true,
      input: {
        kind: 'bank',
        bankCode: 'combank',
        name: 'ComBank Everyday',
        cardLast4: '4417',
        accountNumber: '800123456789',
        startingBalanceMinor: 4_218_050,
      },
    });
  });

  it('records what a credit card owes as a negative balance', () => {
    const result = accountInput(
      form({ ...BASE, name: 'ComBank Credit Card', cardLast4: '4821', startingBalance: '1250000' }),
      'credit_card',
    );
    expect(result).toMatchObject({
      ok: true,
      input: { kind: 'credit_card', startingBalanceMinor: -1_250_000 },
    });
  });

  it('leaves the starting balance out when it is empty', () => {
    expect(accountInput(form({ ...BASE, cardLast4: '4417' }), 'bank')).toStrictEqual({
      ok: true,
      input: { kind: 'bank', bankCode: 'combank', name: 'ComBank Everyday', cardLast4: '4417' },
    });
  });

  it('needs a name and a bank', () => {
    expect(accountInput(form({ ...BASE, name: '  ', cardLast4: '4417' }), 'bank')).toStrictEqual({
      ok: false,
      message: 'Give the account a name.',
    });
    expect(accountInput(form({ ...BASE, bankCode: '', cardLast4: '4417' }), 'bank')).toStrictEqual({
      ok: false,
      message: 'Choose the bank.',
    });
  });

  it('needs a card ending or an account number, so SMS and statements can find it', () => {
    expect(accountInput(form(BASE), 'bank')).toStrictEqual({
      ok: false,
      message: 'Add the card ending or the account number, so SMS and statements can be matched to it.',
    });
  });

  it('checks the digits it is given', () => {
    expect(accountInput(form({ ...BASE, cardLast4: '44a7' }), 'bank')).toStrictEqual({
      ok: false,
      message: 'Card ending is the last 4 digits on the card.',
    });
    expect(accountInput(form({ ...BASE, accountNumber: '12' }), 'bank')).toStrictEqual({
      ok: false,
      message: 'Account number is 6 to 20 digits.',
    });
  });

  it('builds a wallet: its provider, name, currency and balance, no card or account number needed', () => {
    expect(
      accountInput(
        form({ bankCode: 'paypal', name: 'PayPal', currency: 'USD', startingBalance: '12500' }),
        'wallet',
      ),
    ).toStrictEqual({
      ok: true,
      input: {
        kind: 'wallet',
        bankCode: 'paypal',
        name: 'PayPal',
        currency: 'USD',
        startingBalanceMinor: 12_500,
      },
    });
    expect(accountInput(form({ bankCode: 'genie', name: 'Genie' }), 'wallet')).toStrictEqual({
      ok: true,
      input: { kind: 'wallet', bankCode: 'genie', name: 'Genie', currency: 'LKR' },
    });
  });

  it('needs the wallet provider, and a currency Nett offers', () => {
    expect(accountInput(form({ bankCode: '', name: 'PayPal' }), 'wallet')).toStrictEqual({
      ok: false,
      message: 'Choose the wallet.',
    });
    expect(
      accountInput(form({ bankCode: 'paypal', name: 'PayPal', currency: 'XYZ' }), 'wallet'),
    ).toStrictEqual({
      ok: false,
      message: 'Choose the currency the wallet holds.',
    });
  });
});
