/**
 * The "Add account" form as createAccountAction input. Pure, so every refusal is tested.
 * Starting balance arrives in minor units (AmountField's hidden field). A credit card's starting
 * balance is what is owed, typed as a positive amount and stored as a negative balance.
 * A wallet names its provider (bankCode, a wallet code) and its currency; it has no card or
 * account number, because nothing reads it from SMS or statements.
 */
export type AccountKindChoice = 'bank' | 'credit_card' | 'wallet';

/** What a wallet can hold today: rupees, or dollars (PayPal). */
export const WALLET_CURRENCIES = ['LKR', 'USD'] as const;
export type WalletCurrency = (typeof WALLET_CURRENCIES)[number];

export interface NewAccountInput {
  kind: AccountKindChoice;
  bankCode: string;
  name: string;
  cardLast4?: string;
  accountNumber?: string;
  /** Wallets only; bank accounts and cards are in rupees. */
  currency?: WalletCurrency;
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

function isWalletCurrency(value: string): value is WalletCurrency {
  return (WALLET_CURRENCIES as readonly string[]).includes(value);
}

/** The starting balance in minor units: undefined when empty or zero, null when unreadable. */
function startingBalance(data: FormData): number | null | undefined {
  const balance = text(data, 'startingBalance');
  if (balance === '') return undefined;
  const minor = Number(balance);
  if (!Number.isSafeInteger(minor)) return null;
  return minor === 0 ? undefined : minor;
}

function walletInput(data: FormData, name: string, bankCode: string): AccountInputResult {
  if (bankCode === '') return { ok: false, message: 'Choose the wallet.' };
  const currency = text(data, 'currency') || 'LKR';
  if (!isWalletCurrency(currency)) return { ok: false, message: 'Choose the currency the wallet holds.' };
  const minor = startingBalance(data);
  if (minor === null) return { ok: false, message: 'Check the starting balance.' };
  const input: NewAccountInput = { kind: 'wallet', bankCode, name, currency };
  if (minor !== undefined) input.startingBalanceMinor = minor;
  return { ok: true, input };
}

function bankInput(
  data: FormData,
  kind: 'bank' | 'credit_card',
  name: string,
  bankCode: string,
): AccountInputResult {
  const cardLast4 = digits(text(data, 'cardLast4'));
  const accountNumber = digits(text(data, 'accountNumber'));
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
  const minor = startingBalance(data);
  if (minor === null) return { ok: false, message: 'Check the starting balance.' };
  const input: NewAccountInput = { kind, bankCode, name };
  if (cardLast4 !== '') input.cardLast4 = cardLast4;
  if (accountNumber !== '') input.accountNumber = accountNumber;
  if (minor !== undefined) input.startingBalanceMinor = kind === 'credit_card' ? -minor : minor;
  return { ok: true, input };
}

export function accountInput(data: FormData, kind: AccountKindChoice): AccountInputResult {
  const name = text(data, 'name');
  const bankCode = text(data, 'bankCode');
  if (name === '') return { ok: false, message: 'Give the account a name.' };
  return kind === 'wallet' ? walletInput(data, name, bankCode) : bankInput(data, kind, name, bankCode);
}
