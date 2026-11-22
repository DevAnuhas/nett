/**
 * The "Add account" form as createAccountAction input. Pure, so every refusal is tested.
 * Starting balance arrives in minor units (AmountField's hidden field). A credit card's starting
 * balance is what is owed, typed as a positive amount and stored as a negative balance.
 */
export type AccountKindChoice = 'bank' | 'credit_card';

export interface NewAccountInput {
  kind: AccountKindChoice;
  bankCode: string;
  name: string;
  cardLast4?: string;
  accountNumber?: string;
  startingBalanceMinor?: number;
}

export type AccountInputResult = { ok: true; input: NewAccountInput } | { ok: false; message: string };

function text(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/** Digits only: people paste account numbers with spaces or dashes. */
function digits(value: string): string {
  return value.replaceAll(/[\s-]/gu, '');
}

export function accountInput(data: FormData, kind: AccountKindChoice): AccountInputResult {
  const name = text(data, 'name');
  const bankCode = text(data, 'bankCode');
  const cardLast4 = digits(text(data, 'cardLast4'));
  const accountNumber = digits(text(data, 'accountNumber'));
  const balance = text(data, 'startingBalance');
  if (name === '') return { ok: false, message: 'Give the account a name.' };
  if (bankCode === '') return { ok: false, message: 'Choose the bank.' };
  if (cardLast4 === '' && accountNumber === '') {
    return {
      ok: false,
      message: 'Add the card ending or the account number, so SMS and statements can be matched to it.',
    };
  }
  if (cardLast4 !== '' && !/^\d{4}$/u.test(cardLast4)) {
    return { ok: false, message: 'Card ending is the last 4 digits on the card.' };
  }
  if (accountNumber !== '' && !/^\d{6,20}$/u.test(accountNumber)) {
    return { ok: false, message: 'Account number is 6 to 20 digits.' };
  }
  const input: NewAccountInput = { kind, bankCode, name };
  if (cardLast4 !== '') input.cardLast4 = cardLast4;
  if (accountNumber !== '') input.accountNumber = accountNumber;
  if (balance !== '') {
    const minor = Number(balance);
    if (!Number.isSafeInteger(minor)) return { ok: false, message: 'Check the starting balance.' };
    if (minor !== 0) input.startingBalanceMinor = kind === 'credit_card' ? -minor : minor;
  }
  return { ok: true, input };
}
