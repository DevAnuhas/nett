/**
 * ComBank's parser reads the whole alert or nothing (D-140): every number in its place, and only
 * ComBank's own trailing text after it; an alert it reads is stamped in Sri Lanka time, where the
 * bank stamps it, whatever the person's own zone. Synthetic texts only; codes are 000000.
 */
import { describe, expect, it } from 'vitest';
import {
  parseComBankSms,
  readComBankOpening,
  readComBankUnreadCancel,
} from '../../../src/parsers/banks/combank/sms.ts';
import { COMBANK_SAMPLES } from '../../../src/parsers/banks/combank/fixtures/sms.ts';
import type { SmsInput } from '../../../src/types.ts';

function sms(text: string, overrides: Partial<SmsInput> = {}): SmsInput {
  return {
    text,
    sender: 'COMBANK',
    receivedAt: '2026-11-17T14:36:02+05:30',
    timeZone: 'Asia/Colombo',
    ...overrides,
  };
}

describe('combank sms: an alert read whole is stamped in Sri Lanka time', () => {
  it('reads a purchase’s stamp as Sri Lanka time for a profile in New York', () => {
    const input = sms(COMBANK_SAMPLES.purchaseLkr, { timeZone: 'America/New_York' });
    expect(parseComBankSms(input)).toMatchObject({ occurredAt: '2026-11-17T14:34:00+05:30' });
  });

  it('takes a credit’s day from when it arrived in Sri Lanka, for a profile in New York', () => {
    // 21:00 on 20/11 in Colombo is 10:30 that morning in New York: the credit at 20:57 is that day's.
    const input = sms(COMBANK_SAMPLES.credit, {
      timeZone: 'America/New_York',
      receivedAt: '2026-11-20T15:30:00Z',
    });
    expect(parseComBankSms(input)).toMatchObject({ occurredAt: '2026-11-20T20:57:00+05:30' });
  });
});

const PURCHASE = (merchant: string, tail = '.') =>
  `Dear Cardholder, Purchase at ${merchant} for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234${tail}`;
const RECEIPT =
  'Click link to view the Digital Receipt for Withdrawal performed at ComBank ATMs https://vas.combank.net/rec/';

describe('combank sms: reads the whole alert or nothing', () => {
  it.each([
    ['in the merchant', PURCHASE('SAMPLE CAFE 482913')],
    ['in groups in the merchant', PURCHASE('SAMPLE CAFE 482 913')],
    ['after the card', PURCHASE('SAMPLE CAFE COLOMBO 05 LK', '. 000000')],
    ['labelled after the card', PURCHASE('SAMPLE CAFE COLOMBO 05 LK', '. Ref 000000')],
    [
      'in the ATM location',
      'Withdrawal at SAMPLE ATM 482913 LK for LKR 5,000.00 on 22/11/26 05:03 PM from card ending #1234.',
    ],
    [
      'as the receipt token',
      `Withdrawal at CITY OFFICE-1 BR COLOMBO COLK for LKR 5,000.00 on 30/11/26 04:44 PM from card ending #1234. ${RECEIPT}000000`,
    ],
    [
      'after the receipt link',
      `Withdrawal at CITY OFFICE-1 BR COLOMBO COLK for LKR 5,000.00 on 30/11/26 04:44 PM from card ending #1234. ${RECEIPT}XXXXXXXXXXXXXXXX 000000`,
    ],
    [
      'in the declined merchant',
      'Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE 482913 LK on 28/11/26 12:43 PM. Please check your balance and try again.',
    ],
    [
      'after the decline',
      'Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE FOOD DELIVERY 852 LK on 28/11/26 12:43 PM. Please check your balance and try again. 000000',
    ],
    [
      'in the cancelled merchant',
      'YOUR TRANSACTION AT SAMPLE 482913 ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.',
    ],
    ['as the credited account', 'Credit for Rs. 5,000.00 to 000000 at 20:57 at DIGITAL BANKING DIVISION'],
    ['in the credit channel', 'Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING 482913'],
  ])('a code %s is no alert', (_name, text) => {
    expect(parseComBankSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });

  it.each(Object.entries(COMBANK_SAMPLES).filter(([name]) => !name.startsWith('otp')))(
    'still reads the documented %s alert',
    (_name, text) => {
      expect(parseComBankSms(sms(text)).type).not.toBe('unrecognised');
    },
  );
});

describe('combank sms: the opening of an alert it cannot read', () => {
  it('reads a purchase’s amount, card, money out and stamp, and where its figure sits', () => {
    const text = PURCHASE('SAMPLE CAFE 482913');
    const start = text.indexOf('LKR 850.00');
    expect(readComBankOpening(sms(text))).toStrictEqual({
      amount: { minor: 85_000, currency: 'LKR' },
      account: { kind: 'card_last4', value: '1234' },
      direction: 'out',
      occurredAt: '2026-11-17T14:34:00+05:30',
      stamp: '2026-11-17T14:34:00+05:30',
      figure: { start, end: start + 'LKR 850.00'.length },
    });
  });

  it('reads a credit’s account, money in, and its time on the day before when later than the arrival', () => {
    expect(
      readComBankOpening(sms('Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING 482913')),
    ).toMatchObject({
      amount: { minor: 500_000 },
      account: { kind: 'account_number', value: '8000000001' },
      direction: 'in',
      occurredAt: '2026-11-16T20:57:00+05:30',
      figure: { start: 'Credit for '.length, end: 'Credit for Rs. 5,000.00'.length },
    });
  });

  it('reads a withdrawal with no card printed as naming no account', () => {
    expect(
      readComBankOpening(
        sms('Withdrawal at SAMPLE ATM 482913 LK for LKR 5,000.00 on 22/11/26 05:03 PM', {
          receivedAt: '2026-11-22T17:05:00+05:30',
        }),
      ),
    ).toMatchObject({
      account: null,
      direction: 'out',
      occurredAt: '2026-11-22T17:03:00+05:30',
    });
  });

  it.each([
    ['a decline', COMBANK_SAMPLES.declined],
    ['a cancellation', COMBANK_SAMPLES.cancelled],
    [
      'a Sampath alert',
      'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01',
    ],
    ['a reference in place of the figure', 'Purchase at SAMPLE CAFE for REF 482913 on 17/11/26 02:34 PM'],
  ])('reads no opening from %s', (_name, text) => {
    expect(readComBankOpening(sms(text))).toBeNull();
  });

  it('takes no stamp from a Sampath alert pasted after it', () => {
    const text = `${PURCHASE('SAMPLE CAFE 482913')} LKR 7,250.00 debited from AC **0001 via POS at SAMPLE SHOP ON 16/11/26 10:00 40000002\n16/11/2026 13:58:10`;
    expect(readComBankOpening(sms(text))?.occurredAt).toBe('2026-11-17T14:34:00+05:30');
  });

  it('takes the arrival for a stamp more than ten minutes after it', () => {
    const text = PURCHASE('SAMPLE CAFE 482913').replace('02:34 PM', '02:47 PM');
    expect(readComBankOpening(sms(text))).toMatchObject({
      occurredAt: null,
      stamp: '2026-11-17T14:47:00+05:30',
    });
  });
});

describe('combank sms: only a phone number glued to its mask is no code', () => {
  it.each([
    ['after two stars', 'SAMPLE CAFE **482913'],
    ['after a mask of x', 'SAMPLE XX482913'],
    ['after a short mask of x', 'SAMPLE xx4829'],
    ['before stars', 'SAMPLE 482913**0'],
    ['in a phone-shaped run', 'SAMPLE +4829**1300'],
    ['after dots', 'SAMPLE ••482913'],
    ['glued to letters', 'MAXX482913 STORE'],
    ['with four digits before the mask', 'SAMPLE +1000****0000'],
    ['with five digits after the mask', 'SAMPLE +100****00000'],
    ['with no plus', 'SAMPLE 100****0000'],
    ['masked with x', 'SAMPLE +100xxxx0000'],
    ['masked with dots', 'SAMPLE +100••••0000'],
    ['glued to a letter', 'SAMPLE A+100****0000'],
  ])('a code %s is no merchant', (_name, merchant) => {
    expect(parseComBankSms(sms(PURCHASE(merchant)))).toStrictEqual({ type: 'unrecognised' });
  });

  it.each([
    [
      'an ATM location',
      'Withdrawal at SAMPLE ATM **482913 LK for LKR 5,000.00 on 22/11/26 05:03 PM from card ending #1234.',
    ],
    ['a credit channel', 'Credit for Rs. 5,000.00 to 8000000001 at 20:57 at CEFT **482913'],
    [
      'a decline reason',
      'Dear Cardholder, your card was declined due to insufficient 482913 funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE FOOD DELIVERY 852 LK on 28/11/26 12:43 PM. Please check your balance and try again.',
    ],
  ])('a code in %s is no alert', (_name, text) => {
    expect(parseComBankSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });

  it('still reads the documented foreign purchase with its masked phone number', () => {
    expect(parseComBankSms(sms(COMBANK_SAMPLES.purchaseUsd))).toMatchObject({ type: 'card_purchase' });
  });
});

describe('combank sms: a held alert’s opening, from its own text', () => {
  it('takes the stamp that follows the figure, not a date in text after the alert', () => {
    const text = `${PURCHASE('SAMPLE CAFE 482913')} Earlier alert on 10/11/26 09:00 AM`;
    expect(readComBankOpening(sms(text))?.occurredAt).toBe('2026-11-17T14:34:00+05:30');
  });

  it('takes no card from another ComBank alert pasted after it', () => {
    const text =
      'Withdrawal at SAMPLE ATM 482913 LK for LKR 5,000.00 on 17/11/26 02:30 PM Purchase at SAMPLE CAFE for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #9999.';
    expect(readComBankOpening(sms(text))?.account).toBeNull();
  });

  it.each([
    ['thirteen digits', 'Credit for Rs. 5,000.00 to 8000000000001 at 20:57 at DIGITAL BANKING DIVISION'],
    ['a code', 'Credit for Rs. 5,000.00 to 482913 at 20:57 at DIGITAL BANKING DIVISION'],
  ])('asks a credit to an account of %s, naming no account', (_name, text) => {
    expect(readComBankOpening(sms(text))).toMatchObject({
      direction: 'in',
      account: null,
      amount: { minor: 500_000 },
    });
  });

  it('reads a held credit’s time as the day before when it is later than the arrival', () => {
    const text = 'Credit for Rs. 1,000.00 to 8000000001 at 23:58 at DIGITAL BANKING 482913';
    expect(readComBankOpening(sms(text, { receivedAt: '2026-11-18T00:04:00+05:30' }))?.occurredAt).toBe(
      '2026-11-17T23:58:00+05:30',
    );
  });
});

describe('combank sms: a cancel it cannot read', () => {
  it('gives the card, to ask which purchase was cancelled', () => {
    expect(
      readComBankUnreadCancel(
        sms('YOUR TRANSACTION AT SAMPLE 482913 ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.'),
      ),
    ).toStrictEqual({
      kind: 'card_last4',
      value: '1234',
    });
  });

  it.each([
    ['a read cancel', COMBANK_SAMPLES.cancelled],
    ['a purchase', PURCHASE('SAMPLE CAFE 482913')],
  ])('gives nothing for %s', (_name, text) => {
    expect(readComBankUnreadCancel(sms(text))).toBeNull();
  });
});

describe('combank sms: a held alert’s stamp is the first after its figure', () => {
  it('takes no stamp when that one is no date, not a later one', () => {
    const text =
      'Dear Cardholder, Purchase at SAMPLE CAFE 482913 for LKR 850.00 on 31/02/26 02:34 PM has been authorised on your debit card ending #1234. Earlier alert on 10/11/26 09:00 AM';
    expect(readComBankOpening(sms(text))?.occurredAt).toBeNull();
  });
});

describe('combank sms: a cancel after ComBank’s greeting', () => {
  it('reads a greeted cancel whole', () => {
    expect(parseComBankSms(sms(`Dear Cardholder, ${COMBANK_SAMPLES.cancelled}`))).toMatchObject({
      type: 'cancelled',
    });
  });

  it('gives a greeted unread cancel’s card, as the signature that claims it does', () => {
    const text =
      'Dear Cardholder, YOUR TRANSACTION AT SAMPLE 482913 ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.';
    expect(readComBankUnreadCancel(sms(text))).toStrictEqual({ kind: 'card_last4', value: '1234' });
  });
});
