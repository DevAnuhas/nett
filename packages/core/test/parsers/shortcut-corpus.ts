/**
 * The alerts the Shortcut pattern sync test runs: the documented samples, every scenario SMS, the
 * lenient forms the parsers accept, and builder renderings for property tests. Synthetic only.
 */
import {
  COMBANK_SAMPLES,
  combankAtmSms,
  combankCancelSms,
  combankCreditSms,
  combankDeclineSms,
  combankPurchaseSms,
} from '../../src/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES, sampathDebitSms } from '../../src/parsers/banks/sampath/fixtures/sms.ts';
import { SHORTCUT_LENIENT_ALERTS } from '../../src/parsers/fixtures/shortcut.ts';
import type { LocalDateTime } from '../../src/parsers/shared/dates.ts';
import demo from '../fixtures/scenarios/demo-3-months/sms.json';
import dec from '../fixtures/scenarios/two-bank-dec-2026/sms.json';
import nov from '../fixtures/scenarios/two-bank-nov-2026/sms.json';

export interface Fixture {
  source: string;
  bankCode: string;
  text: string;
  receivedAt?: string;
}

const SCENARIOS: readonly (readonly { sender: string; text: string; received_at: string }[])[] = [
  nov,
  dec,
  demo,
];

export const FIXTURES: readonly Fixture[] = [
  ...Object.entries(COMBANK_SAMPLES).map(([key, text]) => ({
    source: `COMBANK_SAMPLES.${key}`,
    bankCode: 'combank',
    text,
  })),
  ...Object.entries(SAMPATH_SAMPLES).map(([key, text]) => ({
    source: `SAMPATH_SAMPLES.${key}`,
    bankCode: 'sampath',
    text,
  })),
  ...SCENARIOS.flatMap((list, i) =>
    list.map((m, j) => ({
      source: `scenario${i}[${j}]`,
      bankCode: m.sender === 'COMBANK' ? 'combank' : 'sampath',
      text: m.text,
      receivedAt: m.received_at,
    })),
  ),
  ...SHORTCUT_LENIENT_ALERTS,
];

/** One rendering of every alert template from the builders, as banks print them. */
export interface AlertSpec {
  descriptor: string;
  at: LocalDateTime;
  amount: number;
  last4: string;
}

export function renderAlerts(s: AlertSpec): Fixture[] {
  const card = { descriptor: s.descriptor, currency: 'LKR', amount: s.amount, at: s.at, last4: s.last4 };
  const debit = { amount: s.amount, at: s.at, suffix: s.last4 };
  return [
    { source: 'combank purchase', bankCode: 'combank', text: combankPurchaseSms(card) },
    { source: 'combank decline', bankCode: 'combank', text: combankDeclineSms(card) },
    {
      source: 'combank cancel',
      bankCode: 'combank',
      text: combankCancelSms({ merchant: s.descriptor, last4: s.last4 }),
    },
    { source: 'combank atm', bankCode: 'combank', text: combankAtmSms(card) },
    {
      source: 'combank credit',
      bankCode: 'combank',
      text: combankCreditSms({
        amount: s.amount,
        accountNumber: `800000${s.last4}`,
        at: s.at,
        channel: s.descriptor,
      }),
    },
    {
      source: 'sampath pos',
      bankCode: 'sampath',
      text: sampathDebitSms({
        ...debit,
        debit: { kind: 'pos', merchant: s.descriptor, terminal: '40000001' },
      }),
    },
    {
      source: 'sampath ecom',
      bankCode: 'sampath',
      text: sampathDebitSms({ ...debit, debit: { kind: 'ecom', merchant: s.descriptor, ref: '99999999' } }),
    },
    {
      source: 'sampath atm',
      bankCode: 'sampath',
      text: sampathDebitSms({ ...debit, debit: { kind: 'atm', location: s.descriptor } }),
    },
    {
      source: 'sampath funds',
      bankCode: 'sampath',
      text: sampathDebitSms({ ...debit, debit: { kind: 'funds' } }),
    },
  ];
}

/** The test alert as the ComBank purchase builder prints it (it must be indistinguishable). */
export function testAlertAsTheBankPrintsIt(): string {
  return combankPurchaseSms({
    descriptor: 'NETT-TEST CONNECTION CHECK',
    currency: 'LKR',
    amount: 100,
    at: { year: 2026, month: 1, day: 1, hour: 12, minute: 0, second: 0 },
    last4: '0000',
  });
}

/** Every documented Sampath debit: each ends with the bank's "Do not Share OTP" footer. */
export const SAMPLE_DEBITS: readonly string[] = Object.values(SAMPATH_SAMPLES);
