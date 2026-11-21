/**
 * Story events. Each one writes what the banks would really produce (SMS text and/or statement
 * rows, in the exact formats the parsers read) plus a fact saying what it means.
 */
import { convertMinor, formatPlain } from '../../../packages/core/src/money.ts';
import type { Minor } from '../../../packages/core/src/types.ts';
import { normalizeMerchant } from '../../../packages/core/src/parsers/merchant.ts';
import {
  combankAtmSms,
  combankCancelSms,
  combankCreditSms,
  combankDeclineSms,
  combankMerchantOtpSms,
  combankPurchaseSms,
} from '../../../packages/core/src/parsers/banks/combank/fixtures/sms.ts';
import { sampathDebitSms } from '../../../packages/core/src/parsers/banks/sampath/fixtures/sms.ts';
import type { Bank, LocalStamp, Person, QuestionAnswer } from './model.ts';
import { ACCOUNTS } from './model.ts';
import type { Timeline } from './timeline.ts';
import { isoAfter, minor, stampAfter, toLocal } from './timeline.ts';

/** Sampath pads particulars so references start in column 32 ('eCom PAYPAL' + 20 spaces + ref). */
const SAMPATH_FIELD = 30;

export function sampathParticulars(prefix: string, name: string, ref: string): string {
  return `${`${prefix} ${name}`.padEnd(SAMPATH_FIELD, ' ')} ${ref}`;
}

export interface PurchaseSpec {
  bank: Bank;
  at: LocalStamp;
  /** Merchant name as the statement prints it (ComBank 'PURCHASE   <name>', Sampath 'POS <name> <tid>'). */
  name: string;
  /** ComBank SMS descriptor (city/country appended); defaults to '<name> COLOMBO 03 LK'. */
  descriptor?: string;
  /** Full statement description, overriding the default for the bank. */
  statementDescription?: string;
  amount: string; // in `currency` (LKR by default)
  currency?: string;
  /** LKR amount the statement posts for a foreign-currency purchase. */
  posted?: string;
  /** Seconds between purchase and SMS receipt; null = SMS never arrived (missed). */
  smsDelay?: number | null;
  /** Statement posting; null = never posts. Defaults to the purchase date. */
  posts?: { date: string; valueDate?: string } | null;
  channel?: 'pos' | 'ecom'; // Sampath
  terminal?: string; // Sampath POS terminal id
  ref?: string; // Sampath eCom reference
  answer: QuestionAnswer;
  sharedWith?: Person[];
  project?: string;
  note?: string;
}

function purchaseSms(t: Timeline, s: PurchaseSpec, descriptor: string): string | undefined {
  if (s.smsDelay === null) return undefined;
  const receivedAt = isoAfter(s.at, s.smsDelay ?? 45);
  if (s.bank === 'combank') {
    const text = combankPurchaseSms({
      descriptor,
      currency: s.currency ?? 'LKR',
      amount: minor(s.amount, s.currency ?? 'LKR'),
      at: toLocal(s.at),
      last4: ACCOUNTS.combank.cardLast4,
    });
    return t.message(ACCOUNTS.combank.smsSender, text, receivedAt);
  }
  const debit =
    s.channel === 'ecom'
      ? ({ kind: 'ecom', merchant: s.name, ref: s.ref ?? '99999999' } as const)
      : ({ kind: 'pos', merchant: s.name, terminal: s.terminal ?? '40000001' } as const);
  const text = sampathDebitSms({ amount: minor(s.amount), at: toLocal(s.at), debit });
  return t.message(ACCOUNTS.sampath.smsSender, text, receivedAt);
}

function purchaseRow(t: Timeline, s: PurchaseSpec, postedMinor: Minor): string | undefined {
  if (s.posts === null) return undefined;
  const posts = s.posts ?? { date: s.at.date };
  let description = s.statementDescription;
  if (description === undefined) {
    if (s.bank === 'combank') description = `PURCHASE   ${s.name}`;
    else if (s.channel === 'ecom') description = sampathParticulars('eCom', s.name, s.ref ?? '99999999');
    else description = sampathParticulars('POS', s.name, s.terminal ?? '40000001');
  }
  return t.row({
    bank: s.bank,
    txnDate: posts.date,
    ...(posts.valueDate === undefined ? {} : { valueDate: posts.valueDate }),
    description,
    amount: -postedMinor,
  });
}

/** A card purchase: SMS (unless missed) and a statement row (unless it never posts). */
export function purchase(t: Timeline, s: PurchaseSpec): string {
  const descriptor = s.descriptor ?? `${s.name} COLOMBO 03 LK`;
  const foreign = s.currency !== undefined && s.currency !== 'LKR';
  if (foreign && s.posts !== null && s.posted === undefined) {
    throw new Error(`${s.name}: posted LKR amount missing`);
  }
  const postedMinor = foreign && s.posted !== undefined ? minor(s.posted) : minor(s.amount);
  const smsId = purchaseSms(t, s, s.bank === 'combank' ? descriptor : s.name);
  const rowId = purchaseRow(t, s, postedMinor);
  return t.fact({
    kind: 'purchase',
    id: t.id('purchase'),
    bank: s.bank,
    merchant: normalizeMerchant(s.bank === 'combank' ? descriptor : s.name),
    date: s.at.date,
    amountMinor: foreign && s.posted === undefined ? 0 : postedMinor,
    ...(foreign ? { original: { minor: minor(s.amount, s.currency), currency: s.currency ?? 'LKR' } } : {}),
    ...(smsId === undefined ? {} : { smsId }),
    ...(rowId === undefined ? {} : { rowId }),
    answer: s.answer,
    ...(s.sharedWith === undefined ? {} : { sharedWith: s.sharedWith }),
    ...(s.project === undefined ? {} : { project: s.project }),
    ...(s.note === undefined ? {} : { note: s.note }),
  });
}

/** An authorisation the merchant cancels: purchase SMS, then the cancellation SMS; never posts. */
export function cancelledPurchase(t: Timeline, s: PurchaseSpec, cancelAfterMinutes: number): string {
  const id = purchase(t, { ...s, posts: null });
  const cancelAt = stampAfter(s.at, cancelAfterMinutes);
  const text = combankCancelSms({ merchant: s.name, last4: ACCOUNTS.combank.cardLast4 });
  const cancelSmsId = t.message(ACCOUNTS.combank.smsSender, text, isoAfter(cancelAt, 20));
  const fact = t.facts.find((f) => f.id === id);
  if (fact?.kind !== 'purchase') throw new Error('cancelled purchase fact missing');
  fact.cancelSmsId = cancelSmsId;
  return id;
}

/** ComBank decline, then the same merchant and amount succeeding on the Sampath card minutes later. */
export function declineThenRetry(
  t: Timeline,
  decline: { at: LocalStamp; descriptor: string; amount: string },
  retry: PurchaseSpec,
): string {
  const text = combankDeclineSms({
    descriptor: decline.descriptor,
    currency: 'LKR',
    amount: minor(decline.amount),
    at: toLocal(decline.at),
  });
  const declineSmsId = t.message(ACCOUNTS.combank.smsSender, text, isoAfter(decline.at, 25));
  const retryId = purchase(t, retry);
  return t.fact({
    kind: 'decline',
    id: t.id('decline'),
    declineSmsId,
    retryPurchase: retryId,
    merchant: normalizeMerchant(decline.descriptor),
    amountMinor: minor(decline.amount),
  });
}

/** Refund of an earlier purchase: 'RETURN SAV <m>' / 'PUR REV <m>' (ComBank), 'eCom/REV <m> <ref>' (Sampath). */
export function refund(
  t: Timeline,
  of: string,
  s: { bank: Bank; date: string; description: string; amount: string },
): string {
  const rowId = t.row({ bank: s.bank, txnDate: s.date, description: s.description, amount: minor(s.amount) });
  return t.fact({ kind: 'refund', id: t.id('refund'), rowId, of, amountMinor: minor(s.amount) });
}

export interface AtmSpec {
  bank: Bank;
  at: LocalStamp;
  location: string; // as the SMS prints it
  statementLocation: string;
  cash: string;
  fee: string; // ComBank: separate 'ATM CHGS' row (0.00 = none); Sampath: folded into the debit
  postsOn: string;
  smsDelay?: number | null;
  receiptUrl?: string;
}

interface AtmRows {
  smsId: string | undefined;
  rowId: string;
  feeRowId: string | undefined;
}

/** ComBank: the SMS states the cash; the statement posts the cash and the fee as separate rows. */
function combankAtm(t: Timeline, s: AtmSpec, cash: Minor, fee: Minor): AtmRows {
  const text = combankAtmSms({
    descriptor: s.location,
    currency: 'LKR',
    amount: cash,
    at: toLocal(s.at),
    last4: ACCOUNTS.combank.cardLast4,
    ...(s.receiptUrl === undefined ? {} : { receiptUrl: s.receiptUrl }),
  });
  const smsId =
    s.smsDelay === null
      ? undefined
      : t.message(ACCOUNTS.combank.smsSender, text, isoAfter(s.at, s.smsDelay ?? 30));
  const rowId = t.row({
    bank: 'combank',
    txnDate: s.postsOn,
    description: `WITHDRAWAL ${s.statementLocation}`,
    amount: -cash,
  });
  const feeRowId =
    fee > 0
      ? t.row({
          bank: 'combank',
          txnDate: s.postsOn,
          description: `ATM CHGS ${s.statementLocation}`,
          amount: -fee,
        })
      : undefined;
  return { smsId, rowId, feeRowId };
}

/** Sampath: one debit of cash + fee, in the SMS and on the statement. */
function sampathAtm(t: Timeline, s: AtmSpec, cash: Minor, fee: Minor): AtmRows {
  const text = sampathDebitSms({
    amount: cash + fee,
    at: toLocal(s.at),
    debit: { kind: 'atm', location: s.location },
  });
  const smsId =
    s.smsDelay === null
      ? undefined
      : t.message(ACCOUNTS.sampath.smsSender, text, isoAfter(s.at, s.smsDelay ?? 30));
  const rowId = t.row({
    bank: 'sampath',
    txnDate: s.postsOn,
    description: `ATM ${s.statementLocation}`,
    amount: -(cash + fee),
  });
  return { smsId, rowId, feeRowId: undefined };
}

export function atm(t: Timeline, s: AtmSpec): string {
  const cash = minor(s.cash);
  const fee = minor(s.fee);
  const { smsId, rowId, feeRowId } =
    s.bank === 'combank' ? combankAtm(t, s, cash, fee) : sampathAtm(t, s, cash, fee);
  if (feeRowId !== undefined) t.fact({ kind: 'fee_row', id: t.id('fee'), rowId: feeRowId });
  return t.fact({
    kind: 'atm',
    id: t.id('atm'),
    bank: s.bank,
    rowId,
    ...(smsId === undefined ? {} : { smsId }),
    cashMinor: cash,
    feeMinor: fee,
    folded: s.bank === 'sampath',
    ...(feeRowId === undefined ? {} : { feeRowId }),
  });
}

/** ComBank -> Sampath over CEFT: ComBank row names the Sampath account, plus its 25.00 fee row. */
export function ownTransferToSampath(
  t: Timeline,
  s: { date: string; arrives: string; amount: string; note: string },
): string {
  const payee = ACCOUNTS.sampath.accountNumber;
  const amount = minor(s.amount);
  const fromRowId = t.row({ bank: 'combank', txnDate: s.date, description: payee, amount: -amount });
  const feeRowId = t.row({
    bank: 'combank',
    txnDate: s.date,
    description: `IB CEFT CHGS ${payee}`,
    amount: -minor('25.00'),
  });
  t.fact({ kind: 'fee_row', id: t.id('fee'), rowId: feeRowId, relatedPayee: payee });
  const toRowId = t.row({ bank: 'sampath', txnDate: s.arrives, description: s.note, amount });
  return t.fact({
    kind: 'own_transfer',
    id: t.id('transfer'),
    from: 'combank',
    fromRowId,
    toRowId,
    amountMinor: amount,
    feeRowId,
  });
}

export function feeRow(
  t: Timeline,
  s: { bank: Bank; date: string; description: string; amount: string },
): string {
  const rowId = t.row({
    bank: s.bank,
    txnDate: s.date,
    description: s.description,
    amount: -minor(s.amount),
  });
  return t.fact({ kind: 'fee_row', id: t.id('fee'), rowId });
}

export function builtIn(
  t: Timeline,
  kind: 'interest' | 'tax' | 'cash_deposit',
  row: { bank: Bank; date: string; description: string; amount: Minor },
): string {
  const rowId = t.row({
    bank: row.bank,
    txnDate: row.date,
    description: row.description,
    amount: row.amount,
  });
  return t.fact({ kind, id: t.id(kind), rowId });
}

export interface MoneySpec {
  bank: Bank;
  date: string;
  description: string;
  counterparty: string;
  amount: string;
  answer: QuestionAnswer;
  /**
   * ComBank credit SMS, or a Sampath 'for Funds' SMS: local time ('HH:MM:SS'), receive delay in
   * seconds, and the local date when it differs from the row date (a credit at 23:58 posting the
   * next day).
   */
  sms?: { date?: string; time: string; delay: number; note?: string };
}

/** ComBank credit alert for a money-in row ('Credit for Rs. ... at HH:MM at ...'). */
function creditSms(t: Timeline, s: MoneySpec, amount: Minor): string | undefined {
  if (s.sms === undefined) return undefined;
  if (s.bank !== 'combank') throw new Error('only ComBank sends credit alerts');
  const at = { date: s.sms.date ?? s.date, time: s.sms.time };
  const text = combankCreditSms({
    amount,
    accountNumber: ACCOUNTS.combank.accountNumber,
    at: toLocal(at),
    channel: 'DIGITAL BANKING DIVISION',
  });
  return t.message(ACCOUNTS.combank.smsSender, text, isoAfter(at, s.sms.delay));
}

/** Sampath 'for Funds Transfer' alert for a money-out row. */
function fundsSms(t: Timeline, s: MoneySpec, amount: Minor): string | undefined {
  if (s.sms === undefined) return undefined;
  if (s.bank !== 'sampath') throw new Error('only Sampath sends transfer-out alerts');
  const at = { date: s.sms.date ?? s.date, time: s.sms.time };
  const debit =
    s.sms.note === undefined ? ({ kind: 'funds' } as const) : ({ kind: 'funds', note: s.sms.note } as const);
  return t.message(
    ACCOUNTS.sampath.smsSender,
    sampathDebitSms({ amount, at: toLocal(at), debit }),
    isoAfter(at, s.sms.delay),
  );
}

/** Money in from outside (salary, repayment, asset sale): row + optional ComBank credit SMS. */
export function moneyIn(t: Timeline, s: MoneySpec): string {
  const amount = minor(s.amount);
  const smsId = creditSms(t, s, amount);
  const rowId = t.row({ bank: s.bank, txnDate: s.date, description: s.description, amount });
  return t.fact({
    kind: 'money_in',
    id: t.id('in'),
    bank: s.bank,
    rowId,
    ...(smsId === undefined ? {} : { smsId }),
    counterparty: s.counterparty,
    amountMinor: amount,
    answer: s.answer,
  });
}

/** Money out to someone else (bare payee, investment, loan): row + optional Sampath 'for Funds' SMS. */
export function moneyOut(t: Timeline, s: MoneySpec): string {
  const amount = minor(s.amount);
  const smsId = fundsSms(t, s, amount);
  const rowId = t.row({ bank: s.bank, txnDate: s.date, description: s.description, amount: -amount });
  return t.fact({
    kind: 'money_out',
    id: t.id('out'),
    bank: s.bank,
    rowId,
    ...(smsId === undefined ? {} : { smsId }),
    counterparty: s.counterparty,
    amountMinor: amount,
    answer: s.answer,
  });
}

/** A 3-D Secure OTP SMS (synthetic code 000000). Must be dropped by ingest. */
export function otp(t: Timeline, s: { at: LocalStamp; merchant: string; amount: string }): string {
  const text = combankMerchantOtpSms({ merchant: s.merchant, amount: minor(s.amount) });
  const smsId = t.message(ACCOUNTS.combank.smsSender, text, isoAfter(s.at, 5));
  return t.fact({ kind: 'otp', id: t.id('otp'), smsId });
}

/** '2026-10-01' -> '01-10-2026' (Sampath prints day-first dates). */
function dmy(iso: string): string {
  return iso.split('-').toReversed().join('-');
}

/** 'Fee:Service Charge01-10-2026 TO 31-10-2026' for the month before `date`. */
export function sampathServiceCharge(t: Timeline, date: string, from: string, to: string): string {
  return feeRow(t, {
    bank: 'sampath',
    date,
    description: `Fee:Service Charge${dmy(from)} TO ${dmy(to)}`,
    amount: '50.00',
  });
}

export function sampathSmsAlertFee(t: Timeline, date: string, yyyymm: string): string {
  return feeRow(t, {
    bank: 'sampath',
    date,
    description: `Fee: SMS_Alerts_${yyyymm}_0770000000`,
    amount: '40.00',
  });
}

/** '100000000001:Int.Pd:01-11-2026 to 30-11-2026' interest credit. */
export function sampathInterest(
  t: Timeline,
  s: { date: string; from: string; to: string; amount: string },
): string {
  const description = `${ACCOUNTS.sampath.accountNumber}:Int.Pd:${dmy(s.from)} to ${dmy(s.to)}`;
  return builtIn(t, 'interest', { bank: 'sampath', date: s.date, description, amount: minor(s.amount) });
}

/** 5 % as a parts-per-million rate, for convertMinor (half-even, integer maths). */
const ADVANCE_INCOME_TAX_PPM = 50_000;

/** ComBank month-end interest and the 5 % advance income tax withheld on it. */
export function combankInterestAndTax(t: Timeline, date: string, interest: string): void {
  const interestMinor = minor(interest);
  const taxMinor = convertMinor(interestMinor, ADVANCE_INCOME_TAX_PPM, 'LKR', 'LKR');
  builtIn(t, 'interest', { bank: 'combank', date, description: 'INTEREST', amount: interestMinor });
  builtIn(t, 'tax', { bank: 'combank', date, description: 'ADVANCE INCOME TAX', amount: -taxMinor });
}

export function lkr(minorUnits: Minor): string {
  return formatPlain(minorUnits, 'LKR');
}
