import { describe, expect, it } from 'vitest';
import { assert, constantFrom, integer, property, record, string } from 'fast-check';
import { parseSampathSms } from '../../../src/parsers/banks/sampath/sms.ts';
import {
  SAMPATH_FOOTER,
  SAMPATH_SAMPLES,
  SAMPATH_SENDER,
  sampathDebitSms,
} from '../../../src/parsers/banks/sampath/fixtures/sms.ts';
import type { ParsedSms, SmsInput } from '../../../src/types.ts';

function sms(text: string, overrides: Partial<SmsInput> = {}): SmsInput {
  return {
    text,
    sender: SAMPATH_SENDER,
    receivedAt: '2026-11-26T14:14:30+05:30',
    timeZone: 'Asia/Colombo',
    ...overrides,
  };
}

const ac = { kind: 'account_suffix', value: '0001' } as const;

function posAt(hour: number, minute: number, second: number): string {
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const ss = String(second).padStart(2, '0');
  return SAMPATH_SAMPLES.pos.replace('14:14:01', `${hh}:${mm}:${ss}`);
}

describe('sampath sms: the documented sample and templates', () => {
  it('parses a POS debit with its 8-digit terminal id', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.pos))).toStrictEqual({
      type: 'card_purchase',
      account: ac,
      merchantRaw: 'SAMPLE CAFE 40000001',
      merchant: 'SAMPLE CAFE',
      amount: { minor: 50_000, currency: 'LKR' },
      occurredAt: '2026-11-26T14:14:01+05:30',
      channel: 'pos',
    } satisfies ParsedSms);
  });

  it('parses an eCom debit with a reference', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.ecom))).toStrictEqual({
      type: 'card_purchase',
      account: ac,
      merchantRaw: 'PAYPAL 99999999',
      merchant: 'PAYPAL',
      amount: { minor: 30_000, currency: 'LKR' },
      occurredAt: '2026-11-12T10:31:44+05:30',
      channel: 'ecom',
    } satisfies ParsedSms);
  });

  it('parses an ATM debit whose amount includes the fee', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.atm))).toStrictEqual({
      type: 'atm_withdrawal',
      account: ac,
      location: 'SAMPLE BANK ATM MAHARAGAMA',
      amount: { minor: 503_000, currency: 'LKR' },
      occurredAt: '2026-11-22T18:10:05+05:30',
      feeFolded: true,
    } satisfies ParsedSms);
  });

  it('parses a funds transfer as money out', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.funds))).toStrictEqual({
      type: 'transfer_out',
      account: ac,
      amount: { minor: 1_500_000, currency: 'LKR' },
      occurredAt: '2026-11-05T09:00:12+05:30',
    } satisfies ParsedSms);
  });

  it('keeps the transfer note as the reference', () => {
    const text = `LKR 50,000.00 debited from AC **0001 for Funds Transfer 8000000001\n10/11/2026 09:00:12\n${SAMPATH_FOOTER}`;
    expect(parseSampathSms(sms(text))).toMatchObject({ type: 'transfer_out', reference: '8000000001' });
  });

  it('normalises a truncated merchant', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.truncated))).toMatchObject({
      merchantRaw: 'SAMPLE STORE - NUGEGOD 40000003',
      merchant: 'SAMPLE STORE',
      amount: { minor: 324_560, currency: 'LKR' },
    });
  });

  it('parses a decline-retry purchase', () => {
    const text = sampathDebitSms({
      amount: 125_000,
      at: { year: 2026, month: 11, day: 24, hour: 12, minute: 47, second: 10 },
      debit: { kind: 'pos', merchant: 'SAMPLE FOOD DELIVERY', terminal: '40000002' },
    });
    expect(parseSampathSms(sms(text))).toMatchObject({
      type: 'card_purchase',
      merchant: 'SAMPLE FOOD DELIVERY',
      occurredAt: '2026-11-24T12:47:10+05:30',
    });
  });
});

describe('sampath sms: variants', () => {
  it.each([
    ['all on one line', SAMPATH_SAMPLES.pos.replaceAll('\n', ' ')],
    ['CRLF', SAMPATH_SAMPLES.pos.replaceAll('\n', '\r\n')],
    ['without the footer', SAMPATH_SAMPLES.pos.split('\n').slice(0, 2).join('\n')],
    [
      'extra spaces',
      SAMPATH_SAMPLES.pos.replace('via POS at', 'via  POS  at').replace('LKR 500.00', 'LKR  500.00'),
    ],
    ['lower case', SAMPATH_SAMPLES.pos.toLowerCase()],
    ['A/C spelling', SAMPATH_SAMPLES.pos.replace('AC **0001', 'A/C **0001')],
  ])('%s', (_name, text) => {
    expect(parseSampathSms(sms(text))).toMatchObject({
      type: 'card_purchase',
      merchant: 'SAMPLE CAFE',
      amount: { minor: 50_000, currency: 'LKR' },
      occurredAt: '2026-11-26T14:14:01+05:30',
      channel: 'pos',
    });
  });

  it('handles midnight and the last second of the day', () => {
    expect(parseSampathSms(sms(posAt(0, 0, 0)))).toMatchObject({ occurredAt: '2026-11-26T00:00:00+05:30' });
    expect(parseSampathSms(sms(posAt(23, 59, 59)))).toMatchObject({
      occurredAt: '2026-11-26T23:59:59+05:30',
    });
  });

  it('accepts a time without seconds', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.pos.replace('14:14:01', '14:14')))).toMatchObject({
      occurredAt: '2026-11-26T14:14:00+05:30',
    });
  });

  it('reads an eCom merchant without a reference', () => {
    const text = `LKR 1,490.00 debited from AC **0001 for eCom SAMPLE STREAMING\n03/11/2026 06:00:00\n${SAMPATH_FOOTER}`;
    expect(parseSampathSms(sms(text))).toMatchObject({ merchant: 'SAMPLE STREAMING', channel: 'ecom' });
  });

  it('routes a full account number', () => {
    const text = SAMPATH_SAMPLES.pos.replace('AC **0001', 'AC 100000000001');
    expect(parseSampathSms(sms(text))).toMatchObject({
      account: { kind: 'account_number', value: '100000000001' },
    });
  });

  it('is not fooled by its own "Do not Share OTP" footer', () => {
    expect(parseSampathSms(sms(SAMPATH_SAMPLES.atm)).type).toBe('atm_withdrawal');
  });

  it('drops a real OTP even with the footer', () => {
    expect(parseSampathSms(sms(`Your Sampath Vishwa login OTP is 000000\n${SAMPATH_FOOTER}`))).toStrictEqual({
      type: 'otp',
    });
  });
});

describe('sampath sms: rejects what it cannot trust', () => {
  it.each([
    ['impossible date', SAMPATH_SAMPLES.pos.replace('26/11/2026', '31/11/2026')],
    ['hour 24', SAMPATH_SAMPLES.pos.replace('14:14:01', '24:00:00')],
    ['zero amount', SAMPATH_SAMPLES.pos.replace('500.00', '0.00')],
    ['bad amount', SAMPATH_SAMPLES.pos.replace('500.00', '5,00.00')],
    ['unknown debit channel', SAMPATH_SAMPLES.pos.replace('via POS at', 'via CHEQUE at')],
    ['credit (not observed)', SAMPATH_SAMPLES.pos.replace('debited from', 'credited to')],
    ['no date', SAMPATH_SAMPLES.pos.replace('26/11/2026 14:14:01', '')],
    ['two-digit year', SAMPATH_SAMPLES.pos.replace('26/11/2026', '26/11/26')],
    [
      'ComBank purchase',
      'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.',
    ],
    ['empty', ''],
  ])('%s -> unrecognised', (_name, text) => {
    expect(parseSampathSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });
});

describe('sampath sms: builders round-trip', () => {
  const at = record({
    year: integer({ min: 2020, max: 2099 }),
    month: integer({ min: 1, max: 12 }),
    day: integer({ min: 1, max: 28 }),
    hour: integer({ min: 0, max: 23 }),
    minute: integer({ min: 0, max: 59 }),
    second: integer({ min: 0, max: 59 }),
  });
  const amount = integer({ min: 1, max: 99_999_999_999 });
  const merchant = constantFrom(
    'SAMPLE CAFE',
    'SAMPLE STORE - NUGEGOD',
    'SAMPLE FOOD DELIVERY',
    'SAMPLE PHARMACY',
  );

  it('pos, ecom, atm and funds', () => {
    assert(
      property(at, amount, merchant, (when, minor, m) => {
        const iso = `${when.year}-${String(when.month).padStart(2, '0')}-${String(when.day).padStart(2, '0')}T${String(when.hour).padStart(2, '0')}:${String(when.minute).padStart(2, '0')}:${String(when.second).padStart(2, '0')}+05:30`;
        const pos = sampathDebitSms({
          amount: minor,
          at: when,
          debit: { kind: 'pos', merchant: m, terminal: '40000009' },
        });
        expect(parseSampathSms(sms(pos))).toMatchObject({
          type: 'card_purchase',
          channel: 'pos',
          amount: { minor },
          occurredAt: iso,
        });
        const ecom = sampathDebitSms({
          amount: minor,
          at: when,
          debit: { kind: 'ecom', merchant: m, ref: '99999999' },
        });
        expect(parseSampathSms(sms(ecom))).toMatchObject({
          type: 'card_purchase',
          channel: 'ecom',
          amount: { minor },
        });
        const atm = sampathDebitSms({ amount: minor, at: when, debit: { kind: 'atm', location: m } });
        expect(parseSampathSms(sms(atm))).toMatchObject({
          type: 'atm_withdrawal',
          feeFolded: true,
          amount: { minor },
        });
        const funds = sampathDebitSms({ amount: minor, at: when, debit: { kind: 'funds' } });
        expect(parseSampathSms(sms(funds))).toMatchObject({ type: 'transfer_out', amount: { minor } });
      }),
    );
  });
});

describe('sampath sms: fuzz', () => {
  it('never throws on arbitrary text', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 400 }), (text) => {
        expect(parseSampathSms(sms(text)).type).toBeTypeOf('string');
      }),
    );
  });

  it('never throws on mutated samples', () => {
    assert(
      property(
        constantFrom(...Object.values(SAMPATH_SAMPLES)),
        integer({ min: 0, max: 200 }),
        integer({ min: 0, max: 20 }),
        string({ maxLength: 8 }),
        (sample, at, cut, insert) => {
          const text = sample.slice(0, at) + insert + sample.slice(at + cut);
          expect(parseSampathSms(sms(text, { timeZone: insert })).type).toBeTypeOf('string');
        },
      ),
    );
  });
});
