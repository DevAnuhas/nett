/**
 * Sampath's parser reads the whole alert or nothing (D-139): every number in it has a place, and
 * only the bank's own inquiry line and footer may follow the time. A text that opens like an alert
 * but does not read exactly gives its opening (amount, account, direction, day) so it can be held
 * and asked, never booked from a guess. Synthetic texts only; codes are 000000.
 */
import { describe, expect, it } from 'vitest';
import { parseSampathSms, readSampathOpening } from '../../../src/parsers/banks/sampath/sms.ts';
import {
  SAMPATH_FOOTER,
  SAMPATH_SAMPLES,
  SAMPATH_SENDER,
} from '../../../src/parsers/banks/sampath/fixtures/sms.ts';
import type { SmsInput } from '../../../src/types.ts';

function sms(text: string): SmsInput {
  return { text, sender: SAMPATH_SENDER, receivedAt: '2026-11-26T14:15:00+05:30', timeZone: 'Asia/Colombo' };
}

const POS_HEAD = 'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001';
const STAMP = '26/11/2026 14:14:01';

/** A code placed anywhere in an alert: the parser never reads it as part of one. */
const CODE_PLACES: readonly (readonly [string, string])[] = [
  ['after the time, same line', `${POS_HEAD}\n${STAMP} 000000\n${SAMPATH_FOOTER}`],
  ['on its own line after the time', `${POS_HEAD}\n${STAMP}\n000000\n${SAMPATH_FOOTER}`],
  [
    'after the inquiry number',
    `${POS_HEAD}\n${STAMP}\nTo Inq Call 0112303050 000000\nGet protected -Do not Share OTP`,
  ],
  ['as the inquiry number', `${POS_HEAD}\n${STAMP}\nTo Inq Call 000000\nGet protected -Do not Share OTP`],
  ['after the footer', `${POS_HEAD}\n${STAMP}\n${SAMPATH_FOOTER} 000000`],
  ['labelled after the time', `${POS_HEAD}\n${STAMP} Ref 000000\n${SAMPATH_FOOTER}`],
  ['after the time, with no footer', `${POS_HEAD}\n${STAMP} 000000\nTo Inq Call 0112303050`],
  ['before the date, after the terminal', `${POS_HEAD} 000000\n${STAMP}\n${SAMPATH_FOOTER}`],
  [
    'in the merchant, glued',
    `LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE000000 40000001\n${STAMP}\n${SAMPATH_FOOTER}`,
  ],
  [
    'as a short terminal id',
    `LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 000000\n${STAMP}\n${SAMPATH_FOOTER}`,
  ],
  [
    'as the eCom reference',
    `LKR 300.00 debited from AC **0001 for eCom PAYPAL 000000\n12/11/2026 10:31:44\n${SAMPATH_FOOTER}`,
  ],
  [
    'in the ATM location',
    `LKR 5,030.00 debited from AC **0001 via ATM at SAMPLE ATM 000000\n22/11/2026 18:10:05\n${SAMPATH_FOOTER}`,
  ],
  [
    'as the funds reference',
    `LKR 15,000.00 debited from AC **0001 for Funds Transfer 000000\n05/11/2026 09:00:12\n${SAMPATH_FOOTER}`,
  ],
  ['a second stamp after the first', `${POS_HEAD}\n${STAMP}\n${STAMP}\n${SAMPATH_FOOTER}`],
];

describe('sampath sms: reads the whole alert or nothing', () => {
  it.each(CODE_PLACES)('a code %s is no alert', (_name, text) => {
    expect(parseSampathSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });

  it('reads an alert with only the footer after the time', () => {
    const text = `${POS_HEAD}\n${STAMP}\nGet protected -Do not Share OTP`;
    expect(parseSampathSms(sms(text))).toMatchObject({ type: 'card_purchase', merchant: 'SAMPLE CAFE' });
  });

  it('reads a POS alert with no terminal id', () => {
    const text = `LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE\n${STAMP}\n${SAMPATH_FOOTER}`;
    expect(parseSampathSms(sms(text))).toMatchObject({ type: 'card_purchase', merchantRaw: 'SAMPLE CAFE' });
  });

  it('keeps short numbers in a merchant name and an account number as the transfer note', () => {
    const shop = `LKR 500.00 debited from AC **0001 via POS at SAMPLE SHOP 05 40000001\n${STAMP}\n${SAMPATH_FOOTER}`;
    expect(parseSampathSms(sms(shop))).toMatchObject({ merchantRaw: 'SAMPLE SHOP 05 40000001' });
    const funds = `LKR 50,000.00 debited from AC **0001 for Funds Transfer 8000000001\n${STAMP}\n${SAMPATH_FOOTER}`;
    expect(parseSampathSms(sms(funds))).toMatchObject({ type: 'transfer_out', reference: '8000000001' });
  });

  it.each(Object.entries(SAMPATH_SAMPLES))('still reads the documented %s alert', (_name, text) => {
    expect(parseSampathSms(sms(text)).type).not.toBe('unrecognised');
  });
});

describe('sampath sms: the opening of an alert it cannot read', () => {
  it('reads the amount, the account, money out and the stamped day', () => {
    const text = `${POS_HEAD}\n${STAMP} 000000\n${SAMPATH_FOOTER}`;
    expect(readSampathOpening(sms(text))).toStrictEqual({
      amount: { minor: 50_000, currency: 'LKR' },
      account: { kind: 'account_suffix', value: '0001' },
      direction: 'out',
      occurredAt: '2026-11-26T14:14:01+05:30',
      stamp: '2026-11-26T14:14:01+05:30',
      figure: { start: 0, end: 'LKR 500.00'.length },
    });
  });

  it('reads money in from a credit and leaves the day to the arrival without a stamp', () => {
    expect(readSampathOpening(sms('Rs. 1,250.00 credited to A/C xx0001 000000'))).toMatchObject({
      amount: { minor: 125_000 },
      direction: 'in',
      occurredAt: null,
      figure: { start: 0, end: 'Rs. 1,250.00'.length },
    });
  });

  it.each([
    ['a ComBank purchase', 'Dear Cardholder, Purchase at SAMPLE CAFE for LKR 850.00 on 17/11/26 02:34 PM.'],
    ['a zero amount', `LKR 0.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP}`],
    ['a bank name first', `Sampath: LKR 500.00 debited from AC **0001\n${STAMP}`],
    ['no account', 'LKR 500.00 debited from your card 000000'],
  ])('reads no opening from %s', (_name, text) => {
    expect(readSampathOpening(sms(text))).toBeNull();
  });

  it('reads no stamped day that is not a real one', () => {
    const text = `${POS_HEAD}\n31/11/2026 14:14:01 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBeNull();
  });
});

describe('sampath sms: a code in a name, in any script or in groups', () => {
  const pos = (merchant: string): string =>
    `LKR 500.00 debited from AC **0001 via POS at ${merchant} 40000001\n${STAMP}\n${SAMPATH_FOOTER}`;
  it.each([
    ['in groups a space apart', pos('SAMPLE CAFE 482 913')],
    ['joined by a dash', pos('SAMPLE CAFE 482-913')],
    ['in pairs', pos('SAMPLE CAFE 48-29-13')],
    ['joined by a dot', pos('SAMPLE CAFE 482.913')],
    ['in Sinhala digits', pos('SAMPLE CAFE ෦෦෦෦෦෦')],
    ['in Tamil digits', pos('SAMPLE CAFE ௦௦௦௦௦௦')],
    ['in Devanagari digits', pos('SAMPLE CAFE ००००००')],
    [
      'as a transfer note in groups',
      `LKR 15,000.00 debited from AC **0001 for Funds Transfer 482 913\n${STAMP}\n${SAMPATH_FOOTER}`,
    ],
  ])('a code %s is no alert', (_name, text) => {
    expect(parseSampathSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });
});

describe('sampath sms: only the shapes Sampath prints', () => {
  it.each([
    [
      'an account longer than its mask',
      `LKR 500.00 debited from AC **0001482913 via POS at SAMPLE CAFE 40000001\n${STAMP}`,
    ],
    [
      'an inquiry number not shaped like one',
      `${POS_HEAD}\n${STAMP}\nTo Inq Call 4829130000\nGet protected -Do not Share OTP`,
    ],
    ['an amount with no cents', `LKR 500 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP}`],
  ])('reads no alert with %s', (_name, text) => {
    expect(parseSampathSms(sms(text))).toStrictEqual({ type: 'unrecognised' });
  });

  it.each([
    [
      'a reference in place of the figure',
      `REF 482913 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP}`,
    ],
    [
      'letters that are no currency',
      `XQZ 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n${STAMP}`,
    ],
    ['an account longer than its mask', 'LKR 500.00 debited from AC **0001482913 000000'],
  ])('reads no opening from %s', (_name, text) => {
    expect(readSampathOpening(sms(text))).toBeNull();
  });

  it('takes the day it arrived for a stamp after it', () => {
    const text = `${POS_HEAD}\n27/11/2026 09:00:00 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBeNull();
  });

  it('keeps a stamp from the day it arrived', () => {
    const text = `${POS_HEAD}\n26/11/2026 14:14:01 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:01+05:30');
  });
});

describe('sampath sms: the stamp an alert it cannot read gives', () => {
  it('reads a stamp with a two-digit year', () => {
    const text = 'Rs. 1,000.00 credited to A/C **0001 000000 26/11/26 14:14';
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:00+05:30');
  });

  it('judges a stamp after the arrival day in the bank’s time zone, not the profile’s', () => {
    // 01:05 on 27/11 in Colombo arrived at 01:10 Colombo time: the same day there, the evening
    // before in New York. The stamp stands, read in the profile's zone as the parser reads it.
    const input = {
      ...sms(`${POS_HEAD}\n27/11/2026 01:05:00 000000`),
      timeZone: 'America/New_York',
      receivedAt: '2026-11-26T19:40:00Z',
    };
    expect(readSampathOpening(input)?.occurredAt).toBe('2026-11-27T01:05:00+05:30');
  });

  it.each([
    ['a year-first date before the stamp', `${POS_HEAD}\n2026/11/25 14:14 000000`],
    ['a year-first date and no stamp', `${POS_HEAD}\n2026/12/01 09:00 000000`],
  ])('reads no stamp from %s', (_name, text) => {
    expect(readSampathOpening(sms(text))?.occurredAt).toBeNull();
  });

  it('takes the four-digit stamp Sampath prints over a short date in the merchant', () => {
    const text = `LKR 500.00 debited from AC **0001 via POS at SALE 01/01/26 10:00 SHOP 40000001\n${STAMP} 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:01+05:30');
  });

  it('keeps the stamp of an old alert shared again today', () => {
    const text = `${POS_HEAD}\n10/11/2026 09:00:00 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-10T09:00:00+05:30');
  });

  it.each([
    [
      'a date and time in the merchant',
      `LKR 500.00 debited from AC **0001 via POS at SALE 24/11/2026 10:00 SHOP 40000001\n${STAMP} 000000`,
    ],
    [
      'a first stamp that is no date',
      `LKR 500.00 debited from AC **0001 via POS at SALE 31/02/2026 10:00 SHOP 40000001\n${STAMP} 000000`,
    ],
    [
      'a first stamp that is no time',
      `LKR 500.00 debited from AC **0001 via POS at SALE 26/11/2026 25:00 SHOP 40000001\n${STAMP} 000000`,
    ],
  ])('takes the last stamp, where Sampath prints it, over %s', (_name, text) => {
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:01+05:30');
  });

  it('keeps a stamp a minute ahead of the arrival, as a phone clock may run', () => {
    const text = `${POS_HEAD}\n26/11/2026 14:16:00 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:16:00+05:30');
  });

  it('takes the arrival for a stamp more than ten minutes after it', () => {
    const text = `${POS_HEAD}\n26/11/2026 14:26:00 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBeNull();
  });

  it('judges a stamp later the same Colombo day by its moment, not its day', () => {
    // Arrived at 00:10 on 26/11 in Colombo (13:40 on 25/11 in New York), stamped 23:50 that day.
    const input = {
      ...sms(`${POS_HEAD}\n26/11/2026 23:50:00 000000`),
      timeZone: 'America/New_York',
      receivedAt: '2026-11-25T18:40:00Z',
    };
    expect(readSampathOpening(input)?.occurredAt).toBeNull();
  });
});

describe('sampath sms: the stamp is the held alert’s own', () => {
  it('takes no stamp from a second alert pasted after the first', () => {
    const text = `${POS_HEAD}\n24/11/2026 09:00:00 000000\nLKR 7,250.00 debited from AC **0001 via POS at SAMPLE STORE 40000002\n26/11/2026 13:58:10\n${SAMPATH_FOOTER}`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-24T09:00:00+05:30');
  });

  it('takes no stamp from anything after the alert’s footer', () => {
    const text = `${POS_HEAD}\n${STAMP} 000000\n${SAMPATH_FOOTER} ref 24/11/2026 09:00`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:01+05:30');
  });

  it.each([
    ['exactly ten minutes ahead stands', '26/11/2026 14:25:00', '2026-11-26T14:25:00+05:30'],
    ['ten minutes and a second ahead is refused', '26/11/2026 14:25:01', null],
  ])('a stamp %s', (_name, stamp, expected) => {
    expect(readSampathOpening(sms(`${POS_HEAD}\n${stamp} 000000`))?.occurredAt).toBe(expected);
  });

  it('keeps a stamp too far ahead to be the question’s day as the retry check’s key', () => {
    expect(readSampathOpening(sms(`${POS_HEAD}\n26/11/2026 14:26:30 000000`))).toMatchObject({
      occurredAt: null,
      stamp: '2026-11-26T14:26:30+05:30',
    });
  });
});

describe('sampath sms: where a held alert’s own text ends', () => {
  it.each([
    [
      'a ComBank alert pasted after it, with no inquiry line or footer between',
      `${POS_HEAD}\n${STAMP} 000000\nDear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.`,
    ],
    [
      'a Sampath alert glued to it',
      `${POS_HEAD}\n${STAMP} 000000LKR 7,250.00 debited from AC **0001 via POS at SAMPLE STORE 40000002\n25/11/2026 13:58:10`,
    ],
    [
      'an inquiry line glued to the stamp, then a date',
      `${POS_HEAD}\n26/11/2026 14:14:01To Inq Call 0112303050 24/11/2026 09:00:00\nGet protected -Do not Share OTP`,
    ],
    [
      'the inquiry line alone, then a date',
      `${POS_HEAD}\n${STAMP} 000000\nTo Inq Call 0112303050 24/11/2026 09:00`,
    ],
    [
      'the footer alone, then a date',
      `${POS_HEAD}\n${STAMP} 000000\nGet protected -Do not Share OTP 24/11/2026 09:00`,
    ],
  ])('takes no stamp from %s', (_name, text) => {
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:01+05:30');
  });

  it.each([
    ['a word that starts with the inquiry line’s', 'SAMPLE TO INQ CALLS LTD'],
    ['a word that starts with the footer’s', 'SAMPLE GET PROTECTEDLY'],
  ])('is not ended by %s', (_name, merchant) => {
    const text = `LKR 500.00 debited from AC **0001 via POS at ${merchant} 40000001\n${STAMP} 000000`;
    expect(readSampathOpening(sms(text))?.occurredAt).toBe('2026-11-26T14:14:01+05:30');
  });
});

describe('sampath sms: an alert read whole is stamped in Sri Lanka time', () => {
  it('reads the stamp as Sri Lanka time for a profile in New York', () => {
    const input = {
      ...sms(SAMPATH_SAMPLES.pos),
      timeZone: 'America/New_York',
      receivedAt: '2026-11-26T08:45:00Z',
    };
    expect(parseSampathSms(input)).toMatchObject({ occurredAt: '2026-11-26T14:14:01+05:30' });
  });
});
