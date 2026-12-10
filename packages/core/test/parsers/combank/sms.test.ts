import { describe, expect, it } from 'vitest';
import { assert, constantFrom, integer, property, record, string } from 'fast-check';
import { parseComBankSms } from '../../../src/parsers/banks/combank/sms.ts';
import {
  COMBANK_SAMPLES,
  COMBANK_SENDER,
  combankAtmSms,
  combankCancelSms,
  combankCreditSms,
  combankDeclineSms,
  combankMerchantOtpSms,
  combankPurchaseSms,
} from '../../../src/parsers/banks/combank/fixtures/sms.ts';
import { normalizeMerchant } from '../../../src/parsers/index.ts';
import type { ParsedSms, SmsInput } from '../../../src/types.ts';

function sms(text: string, overrides: Partial<SmsInput> = {}): SmsInput {
  return {
    text,
    sender: COMBANK_SENDER,
    receivedAt: '2026-11-17T21:05:00+05:30',
    timeZone: 'Asia/Colombo',
    ...overrides,
  };
}

const card = { kind: 'card_last4', value: '1234' } as const;

describe('combank SMS: the documented samples', () => {
  it('parses an LKR purchase', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.purchaseLkr))).toStrictEqual({
      type: 'card_purchase',
      account: card,
      merchantRaw: 'SAMPLE CAFE COLOMBO 05 LK',
      merchant: 'SAMPLE CAFE',
      country: 'LK',
      amount: { minor: 85_000, currency: 'LKR' },
      occurredAt: '2026-11-17T14:34:00+05:30',
      channel: 'card',
    } satisfies ParsedSms);
  });

  it('parses a foreign-currency purchase in the stated currency', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.purchaseUsd))).toStrictEqual({
      type: 'card_purchase',
      account: card,
      merchantRaw: 'EXAMPLEHOST.COM* AB12CD +100****0000 US',
      merchant: 'EXAMPLEHOST.COM',
      country: 'US',
      amount: { minor: 350, currency: 'USD' },
      occurredAt: '2026-11-16T06:12:00+05:30',
      channel: 'card',
    } satisfies ParsedSms);
  });

  it('parses a decline (no card named, no money moved)', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.declined))).toStrictEqual({
      type: 'declined',
      account: null,
      merchantRaw: 'SAMPLE FOOD DELIVERY 852 LK',
      merchant: 'SAMPLE FOOD DELIVERY',
      amount: { minor: 125_000, currency: 'LKR' },
      occurredAt: '2026-11-28T12:43:00+05:30',
      reason: 'insufficient funds',
    } satisfies ParsedSms);
  });

  it('parses a cancellation without amount or date', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.cancelled))).toStrictEqual({
      type: 'cancelled',
      account: card,
      merchantPrefix: 'SAMPLE FOOD DELIVERY',
    } satisfies ParsedSms);
  });

  it('parses an ATM withdrawal (fee not folded)', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.atm))).toStrictEqual({
      type: 'atm_withdrawal',
      account: card,
      location: 'OTHERBANK OLD ROAD R LK',
      amount: { minor: 500_000, currency: 'LKR' },
      occurredAt: '2026-11-22T17:03:00+05:30',
      feeFolded: false,
    } satisfies ParsedSms);
  });

  it('parses an ATM withdrawal with the digital receipt link', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.atmWithReceipt))).toStrictEqual({
      type: 'atm_withdrawal',
      account: card,
      location: 'CITY OFFICE-1 BR COLOMBO COLK',
      amount: { minor: 500_000, currency: 'LKR' },
      occurredAt: '2026-11-30T16:44:00+05:30',
      feeFolded: false,
    } satisfies ParsedSms);
  });

  it('parses an account credit using the receive date in the owner time zone', () => {
    expect(
      parseComBankSms(sms(COMBANK_SAMPLES.credit, { receivedAt: '2026-11-17T21:05:00+05:30' })),
    ).toStrictEqual({
      type: 'account_credit',
      account: { kind: 'account_number', value: '8000000001' },
      amount: { minor: 500_000, currency: 'LKR' },
      occurredAt: '2026-11-17T20:57:00+05:30',
      channel: 'DIGITAL BANKING DIVISION',
    } satisfies ParsedSms);
  });

  it.each([COMBANK_SAMPLES.otpLogin, COMBANK_SAMPLES.otpMerchant])('drops OTP %#', (text) => {
    expect(parseComBankSms(sms(text))).toStrictEqual({ type: 'otp' });
  });
});

describe('combank SMS: account credit dates', () => {
  it('uses the receive date when the receive time is given in UTC', () => {
    const parsed = parseComBankSms(sms(COMBANK_SAMPLES.credit, { receivedAt: '2026-11-17T15:35:00Z' }));
    expect(parsed).toMatchObject({ occurredAt: '2026-11-17T20:57:00+05:30' });
  });

  it('moves to the previous day when the credit time is after the receive time (midnight crossing)', () => {
    const text = 'Credit for Rs. 1,000.00 to 8000000001 at 23:58 at DIGITAL BANKING DIVISION';
    const parsed = parseComBankSms(sms(text, { receivedAt: '2026-11-21T00:04:30+05:30' }));
    expect(parsed).toMatchObject({ occurredAt: '2026-11-20T23:58:00+05:30' });
  });

  it('tolerates a bank clock slightly ahead of the phone', () => {
    const text = 'Credit for Rs. 1,000.00 to 8000000001 at 10:05 at DIGITAL BANKING DIVISION';
    const parsed = parseComBankSms(sms(text, { receivedAt: '2026-11-21T10:01:00+05:30' }));
    expect(parsed).toMatchObject({ occurredAt: '2026-11-21T10:05:00+05:30' });
  });

  it('reads the time as Sri Lanka time, whatever the owner time zone (D-140)', () => {
    // Received at 22:00 in London, 02:30 the next day in Colombo: 20:57 there was the day before.
    const parsed = parseComBankSms(
      sms(COMBANK_SAMPLES.credit, { receivedAt: '2026-07-01T22:00:00+01:00', timeZone: 'Europe/London' }),
    );
    expect(parsed).toMatchObject({ occurredAt: '2026-07-01T20:57:00+05:30' });
  });

  it('falls back to Asia/Colombo for an invalid time zone', () => {
    const parsed = parseComBankSms(sms(COMBANK_SAMPLES.purchaseLkr, { timeZone: 'Not/AZone' }));
    expect(parsed).toMatchObject({ occurredAt: '2026-11-17T14:34:00+05:30' });
  });

  it('is unrecognised when the receive time is unusable', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.credit, { receivedAt: 'yesterday' }))).toStrictEqual({
      type: 'unrecognised',
    });
  });

  it('routes a masked account number by its suffix', () => {
    const text = 'Credit for Rs. 5,000.00 to XXXXXX0001 at 20:57 at DIGITAL BANKING DIVISION';
    expect(parseComBankSms(sms(text))).toMatchObject({ account: { kind: 'account_suffix', value: '0001' } });
  });

  it('accepts LKR instead of Rs. and a missing channel', () => {
    const text = 'Credit for LKR 5000.00 to 8000000001 at 08:15';
    expect(parseComBankSms(sms(text, { receivedAt: '2026-11-17T08:16:00+05:30' }))).toStrictEqual({
      type: 'account_credit',
      account: { kind: 'account_number', value: '8000000001' },
      amount: { minor: 500_000, currency: 'LKR' },
      occurredAt: '2026-11-17T08:15:00+05:30',
      channel: '',
    } satisfies ParsedSms);
  });
});

describe('combank SMS: synthetic variants', () => {
  it.each([
    [
      'extra spaces and line breaks',
      'Dear  Cardholder,\nPurchase at   SAMPLE CAFE   COLOMBO 05 LK  for LKR  850.00 on 17/11/26  02:34 PM has been authorised on your debit card ending #1234.',
      {
        merchant: 'SAMPLE CAFE',
        merchantRaw: 'SAMPLE CAFE COLOMBO 05 LK',
        occurredAt: '2026-11-17T14:34:00+05:30',
      },
    ],
    [
      'glued city and country',
      'Dear Cardholder, Purchase at SAMPLE STORE NUGEGODA COLK for LKR 2,345.50 on 03/11/26 09:05 AM has been authorised on your debit card ending #1234.',
      { merchant: 'SAMPLE STORE', country: 'LK', amount: { minor: 234_550, currency: 'LKR' } },
    ],
    [
      'merchant glued to the city',
      'Dear Cardholder, Purchase at SAMPLE MART STRCOLOMBO 01 LK for LKR 1,000.00 on 03/11/26 09:05 AM has been authorised on your debit card ending #1234.',
      { merchant: 'SAMPLE MART STR', country: 'LK' },
    ],
    [
      '12:05 AM is just after midnight',
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 08/11/26 12:05 AM has been authorised on your debit card ending #1234.',
      { occurredAt: '2026-11-08T00:05:00+05:30' },
    ],
    [
      '12:59 PM is just before one in the afternoon',
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 08/11/26 12:59 PM has been authorised on your debit card ending #1234.',
      { occurredAt: '2026-11-08T12:59:00+05:30' },
    ],
    [
      '11:59 PM',
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 31/12/26 11:59 PM has been authorised on your debit card ending #1234.',
      { occurredAt: '2026-12-31T23:59:00+05:30' },
    ],
    [
      'GBP',
      'Dear Cardholder, Purchase at SAMPLE BOOKS LONDON GB for GBP 12.99 on 05/11/26 10:00 AM has been authorised on your debit card ending #1234.',
      { amount: { minor: 1299, currency: 'GBP' }, country: 'GB', merchant: 'SAMPLE BOOKS LONDON' },
    ],
    [
      'EUR',
      'Dear Cardholder, Purchase at SAMPLEAPPS.COM LU for EUR 4.99 on 05/11/26 10:00 AM has been authorised on your debit card ending #1234.',
      { amount: { minor: 499, currency: 'EUR' }, country: 'LU', merchant: 'SAMPLEAPPS.COM' },
    ],
    [
      'SGD',
      'Dear Cardholder, Purchase at SAMPLE AIRLINE SG for SGD 1,234.56 on 05/11/26 10:00 AM has been authorised on your debit card ending #1234.',
      { amount: { minor: 123_456, currency: 'SGD' }, country: 'SG', merchant: 'SAMPLE AIRLINE' },
    ],
    [
      'no thousands separator',
      'Dear Cardholder, Purchase at SAMPLE TV COLOMBO 03 LK for LKR 125000.00 on 05/11/26 10:00 AM has been authorised on your debit card ending #1234.',
      { amount: { minor: 12_500_000, currency: 'LKR' } },
    ],
    [
      'millions with separators',
      'Dear Cardholder, Purchase at SAMPLE MOTORS COLOMBO 02 LK for LKR 1,250,000.00 on 05/11/26 10:00 AM has been authorised on your debit card ending #1234.',
      { amount: { minor: 125_000_000, currency: 'LKR' } },
    ],
    [
      'American spelling and lower case',
      'dear cardholder, purchase at sample cafe colombo 05 lk for lkr 850.00 on 17/11/26 02:34 pm has been authorized on your debit card ending #1234.',
      {
        merchant: 'SAMPLE CAFE',
        amount: { minor: 85_000, currency: 'LKR' },
        occurredAt: '2026-11-17T14:34:00+05:30',
      },
    ],
    [
      'credit card, no full stop',
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your credit card ending #9876',
      { account: { kind: 'card_last4', value: '9876' } },
    ],
    [
      'four-digit year',
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/2026 02:34 PM has been authorised on your debit card ending #1234.',
      { occurredAt: '2026-11-17T14:34:00+05:30' },
    ],
    [
      'PayPal-funded purchase',
      'Dear Cardholder, Purchase at PAYPAL *SAMPLEGAMES 4029357733 GB for LKR 2,990.00 on 12/11/26 11:20 PM has been authorised on your debit card ending #1234.',
      { merchant: 'SAMPLEGAMES', merchantRaw: 'PAYPAL *SAMPLEGAMES 4029357733 GB', country: 'GB' },
    ],
  ])('purchase: %s', (_name, text, expected) => {
    const parsed = parseComBankSms(sms(text));
    expect(parsed.type).toBe('card_purchase');
    expect(parsed).toMatchObject(expected);
  });

  it('reads the cancellation merchant case-insensitively and with odd spacing', () => {
    expect(
      parseComBankSms(
        sms('Your transaction at  Sample Food   Delivery on your card ending with 1234 has been canceled.'),
      ),
    ).toStrictEqual({ type: 'cancelled', account: card, merchantPrefix: 'SAMPLE FOOD DELIVERY' });
  });

  it('parses a decline with a different reason', () => {
    const text = combankDeclineSms({
      descriptor: 'SAMPLE SHOES COLOMBO 07 LK',
      currency: 'LKR',
      amount: 1_890_000,
      at: { year: 2026, month: 11, day: 9, hour: 0, minute: 12, second: 0 },
      reason: 'card expired',
    });
    expect(parseComBankSms(sms(text))).toMatchObject({
      type: 'declined',
      reason: 'card expired',
      merchant: 'SAMPLE SHOES',
      amount: { minor: 1_890_000, currency: 'LKR' },
      occurredAt: '2026-11-09T00:12:00+05:30',
    });
  });

  it('parses a foreign ATM withdrawal in the stated currency', () => {
    const text =
      'Withdrawal at SAMPLE BANK ATM SINGAPORE SG for SGD 100.00 on 05/11/26 10:00 AM from card ending #1234.';
    expect(parseComBankSms(sms(text))).toMatchObject({
      type: 'atm_withdrawal',
      amount: { minor: 10_000, currency: 'SGD' },
      location: 'SAMPLE BANK ATM SINGAPORE SG',
    });
  });
});

describe('combank SMS: rejects what it cannot trust', () => {
  it.each([
    ['impossible date', COMBANK_SAMPLES.purchaseLkr.replace('17/11/26', '31/02/26')],
    ['month 13', COMBANK_SAMPLES.purchaseLkr.replace('17/11/26', '17/13/26')],
    ['hour 13 PM', COMBANK_SAMPLES.purchaseLkr.replace('02:34 PM', '13:34 PM')],
    ['minute 60', COMBANK_SAMPLES.purchaseLkr.replace('02:34 PM', '02:60 PM')],
    ['too many decimals', COMBANK_SAMPLES.purchaseLkr.replace('850.00', '850.005')],
    ['broken grouping', COMBANK_SAMPLES.purchaseLkr.replace('850.00', '8,50.00')],
    ['zero amount', COMBANK_SAMPLES.purchaseLkr.replace('850.00', '0.00')],
    ['zero ATM amount', COMBANK_SAMPLES.atm.replace('5,000.00', '0.00')],
    ['zero credit', COMBANK_SAMPLES.credit.replace('5,000.00', '0.00')],
    ['three-digit card', COMBANK_SAMPLES.purchaseLkr.replace('#1234', '#123')],
    ['credit time 25:00', COMBANK_SAMPLES.credit.replace('20:57', '25:00')],
    [
      'Sampath debit',
      'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01',
    ],
    ['marketing', 'Enjoy 20% off at SAMPLE CAFE with your ComBank card this weekend!'],
    ['empty', ''],
  ])('%s -> unrecognised', (_name, text) => {
    expect(parseComBankSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });
});

describe('combank SMS: builders round-trip through the parser', () => {
  const descriptorWord = constantFrom(
    'SAMPLE',
    'CAFE',
    'STORE',
    'FOOD',
    'MART',
    'BOOKS',
    'PHARMACY',
    'HOUSE',
  );
  const descriptor = record({
    a: descriptorWord,
    b: descriptorWord,
    city: constantFrom('COLOMBO 05', 'NUGEGODA', 'KANDY', ''),
  }).map(({ a, b, city }) => `${a} ${b} ${city} LK`.replaceAll(/\s+/gu, ' '));
  const at = record({
    year: integer({ min: 2020, max: 2099 }),
    month: integer({ min: 1, max: 12 }),
    day: integer({ min: 1, max: 28 }),
    hour: integer({ min: 0, max: 23 }),
    minute: integer({ min: 0, max: 59 }),
    second: constantFrom(0),
  });
  const amount = integer({ min: 1, max: 99_999_999_999 });
  const currency = constantFrom('LKR', 'USD', 'GBP', 'EUR', 'SGD');

  it('purchase', () => {
    assert(
      property(descriptor, at, amount, currency, (d, when, minor, ccy) => {
        const parsed = parseComBankSms(
          sms(combankPurchaseSms({ descriptor: d, currency: ccy, amount: minor, at: when, last4: '1234' })),
        );
        const hh = String(when.hour).padStart(2, '0');
        const mm = String(when.minute).padStart(2, '0');
        expect(parsed).toMatchObject({
          type: 'card_purchase',
          merchant: normalizeMerchant(d),
          amount: { minor, currency: ccy },
          occurredAt: `${when.year}-${String(when.month).padStart(2, '0')}-${String(when.day).padStart(2, '0')}T${hh}:${mm}:00+05:30`,
        });
      }),
    );
  });

  it('atm', () => {
    assert(
      property(descriptor, at, amount, (d, when, minor) => {
        const text = combankAtmSms({
          descriptor: d,
          currency: 'LKR',
          amount: minor,
          at: when,
          last4: '1234',
        });
        expect(parseComBankSms(sms(text))).toMatchObject({
          type: 'atm_withdrawal',
          amount: { minor, currency: 'LKR' },
        });
      }),
    );
  });

  it('decline, cancel and credit', () => {
    assert(
      property(descriptor, at, amount, (d, when, minor) => {
        const decline = combankDeclineSms({ descriptor: d, currency: 'LKR', amount: minor, at: when });
        expect(parseComBankSms(sms(decline))).toMatchObject({
          type: 'declined',
          merchant: normalizeMerchant(d),
        });
        const cancel = combankCancelSms({ merchant: normalizeMerchant(d), last4: '1234' });
        expect(parseComBankSms(sms(cancel))).toMatchObject({
          type: 'cancelled',
          merchantPrefix: normalizeMerchant(d),
        });
        const credit = combankCreditSms({
          amount: minor,
          accountNumber: '8000000001',
          at: when,
          channel: 'DIGITAL BANKING DIVISION',
        });
        expect(parseComBankSms(sms(credit, { receivedAt: '2026-11-17T23:59:59+05:30' }))).toMatchObject({
          type: 'account_credit',
          amount: { minor, currency: 'LKR' },
        });
      }),
    );
  });

  it('merchant OTP builder output is dropped', () => {
    expect(
      parseComBankSms(sms(combankMerchantOtpSms({ merchant: 'SAMPLE TELCO PLC', amount: 400_000 }))),
    ).toStrictEqual({
      type: 'otp',
    });
  });
});

describe('combank SMS: fuzz', () => {
  it('never throws on arbitrary text', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 400 }), (text) => {
        expect(parseComBankSms(sms(text)).type).toBeTypeOf('string');
      }),
    );
  });

  it('never throws on mutated samples', () => {
    const samples = Object.values(COMBANK_SAMPLES);
    assert(
      property(
        constantFrom(...samples),
        integer({ min: 0, max: 300 }),
        integer({ min: 0, max: 20 }),
        string({ maxLength: 8 }),
        (sample, at, cut, insert) => {
          const text = sample.slice(0, at) + insert + sample.slice(at + cut);
          expect(parseComBankSms(sms(text, { receivedAt: insert, timeZone: insert })).type).toBeTypeOf(
            'string',
          );
        },
      ),
    );
  });
});
