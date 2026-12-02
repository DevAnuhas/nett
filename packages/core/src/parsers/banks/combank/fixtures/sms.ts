/**
 * Synthetic ComBank SMS: the samples from docs/bank-formats.md verbatim, and builders that render
 * every template exactly as the bank does. Used by parser tests, the scenario generator and any
 * other package that needs realistic ComBank alerts. Synthetic data only.
 */
import { formatPlain } from '../../../../money.ts';
import type { Currency, Minor } from '../../../../types.ts';
import type { LocalDateTime } from '../../../shared/dates.ts';

export const COMBANK_SENDER = 'COMBANK';

/** The samples in docs/bank-formats.md, verbatim. */
export const COMBANK_SAMPLES = {
  purchaseLkr:
    'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.',
  purchaseUsd:
    'Dear Cardholder, Purchase at EXAMPLEHOST.COM* AB12CD +100****0000 US for USD 3.50 on 16/11/26 06:12 AM has been authorised on your debit card ending #1234.',
  declined:
    'Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE FOOD DELIVERY 852 LK on 28/11/26 12:43 PM. Please check your balance and try again.',
  cancelled: 'YOUR TRANSACTION AT SAMPLE FOOD DELIVERY ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.',
  atm: 'Withdrawal at OTHERBANK OLD ROAD R LK for LKR 5,000.00 on 22/11/26 05:03 PM from card ending #1234.',
  atmWithReceipt:
    'Withdrawal at CITY OFFICE-1 BR COLOMBO COLK for LKR 5,000.00 on 30/11/26 04:44 PM from card ending #1234. Click link to view the Digital Receipt for Withdrawal performed at ComBank ATMs https://vas.combank.net/rec/XXXXXXXXXXXXXXXX',
  credit: 'Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING DIVISION',
  otpLogin:
    'Please use the following OTP: 000000 to complete your Interactive Statement login. DO NOT share this code with anyone.',
  otpMerchant:
    "Dear Cardholder, please verify the merchant name and transaction amount before entering the One Time Password (OTP). Keep your OTP confidential and do not share it with anyone. Your OTP at Merchant 'SAMPLE TELCO PLC' for LKR 4,000.00 is 000000",
} as const;

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** '17/11/26 02:34 PM' */
export function combankSmsDateTime(at: LocalDateTime): string {
  const h12 = at.hour % 12 === 0 ? 12 : at.hour % 12;
  const meridiem = at.hour < 12 ? 'AM' : 'PM';
  return `${two(at.day)}/${two(at.month)}/${two(at.year % 100)} ${two(h12)}:${two(at.minute)} ${meridiem}`;
}

/** '1,250.00', or '1250.00' when `grouping` is false (a variant seen in other banks' alerts). */
export function smsAmount(minor: Minor, currency: Currency, grouping = true): string {
  const text = formatPlain(minor, currency);
  return grouping ? text : text.replaceAll(',', '');
}

export interface ComBankCardSpec {
  descriptor: string; // merchant (or ATM location) descriptor as the card network prints it
  currency: Currency;
  amount: Minor; // positive, in `currency` minor units
  at: LocalDateTime; // transaction time, owner's local time
  last4: string;
}

export function combankPurchaseSms(s: ComBankCardSpec): string {
  return `Dear Cardholder, Purchase at ${s.descriptor} for ${s.currency} ${smsAmount(s.amount, s.currency)} on ${combankSmsDateTime(s.at)} has been authorised on your debit card ending #${s.last4}.`;
}

export function combankDeclineSms(s: Omit<ComBankCardSpec, 'last4'> & { reason?: string }): string {
  return `Dear Cardholder, your card was declined due to ${s.reason ?? 'insufficient funds'}. The attempted transaction amount was ${s.currency} ${smsAmount(s.amount, s.currency)} at ${s.descriptor} on ${combankSmsDateTime(s.at)}. Please check your balance and try again.`;
}

export function combankCancelSms(s: { merchant: string; last4: string }): string {
  return `YOUR TRANSACTION AT ${s.merchant.toUpperCase()} ON YOUR CARD ENDING WITH ${s.last4} HAS BEEN CANCELLED.`;
}

export function combankAtmSms(s: ComBankCardSpec & { receiptUrl?: string }): string {
  const base = `Withdrawal at ${s.descriptor} for ${s.currency} ${smsAmount(s.amount, s.currency)} on ${combankSmsDateTime(s.at)} from card ending #${s.last4}.`;
  return s.receiptUrl === undefined
    ? base
    : `${base} Click link to view the Digital Receipt for Withdrawal performed at ComBank ATMs ${s.receiptUrl}`;
}

/** 'Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING DIVISION' (no date). */
export function combankCreditSms(s: {
  amount: Minor;
  accountNumber: string;
  at: LocalDateTime;
  channel: string;
}): string {
  return `Credit for Rs. ${smsAmount(s.amount, 'LKR')} to ${s.accountNumber} at ${two(s.at.hour)}:${two(s.at.minute)} at ${s.channel}`;
}

/** Merchant 3-D Secure OTP. Synthetic code 000000 only. */
export function combankMerchantOtpSms(s: { merchant: string; amount: Minor }): string {
  return `Dear Cardholder, please verify the merchant name and transaction amount before entering the One Time Password (OTP). Keep your OTP confidential and do not share it with anyone. Your OTP at Merchant '${s.merchant}' for LKR ${smsAmount(s.amount, 'LKR')} is 000000`;
}
