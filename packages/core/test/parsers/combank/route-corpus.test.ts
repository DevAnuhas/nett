/**
 * ComBank's own sender, end to end in core (D-140): `otp` is dropped before anything is stored;
 * `read` is booked as the alert its parser reads whole; `held` is stored masked and asked with its
 * opening's amount; `ignored` is stored masked and counted. A number out of place is never `read`,
 * and nothing `held` or `ignored` keeps a digit outside its opening's figure. The server's wiring is
 * pinned by its DB tests (`ingest-combank-exact.test.ts`). Synthetic texts only; codes are 000000.
 */
import { describe, expect, it } from 'vitest';
import { smsDropFor } from '../../../src/formats/sms-filter.ts';
import { maskedSmsBody } from '../../../src/formats/stored-sms.ts';
import { parseComBankSms, readComBankOpening } from '../../../src/parsers/banks/combank/sms.ts';
import { COMBANK_SAMPLES } from '../../../src/parsers/banks/combank/fixtures/sms.ts';
import type { SmsInput } from '../../../src/types.ts';

type Outcome = 'otp' | 'read' | 'held' | 'ignored';

function sms(text: string): SmsInput {
  return { text, sender: 'COMBANK', receivedAt: '2026-11-30T18:00:00+05:30', timeZone: 'Asia/Colombo' };
}

/** What ComBank's route does with a text: the floor, then the parser, then the opening. */
function outcome(text: string): Outcome {
  if (smsDropFor(text, { bound: false }) === 'otp') return 'otp';
  if (parseComBankSms(sms(text)).type !== 'unrecognised') return 'read';
  return readComBankOpening(sms(text)) === null ? 'ignored' : 'held';
}

const PURCHASE = (merchant: string, tail = '.') =>
  `Dear Cardholder, Purchase at ${merchant} for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234${tail}`;

const ROWS: readonly (readonly [string, string, Outcome])[] = [
  // --- The documented alerts: read.
  ...Object.entries(COMBANK_SAMPLES)
    .filter(([name]) => !name.startsWith('otp'))
    .map(([name, text]) => [`the documented ${name} alert`, text, 'read'] as const),

  // --- A code where a merchant, location, note or trailing text would be: held when money moved.
  ['a code in the merchant', PURCHASE('SAMPLE CAFE 482913'), 'held'],
  ['a code in groups in the merchant', PURCHASE('SAMPLE CAFE 482 913'), 'held'],
  ['a dotted code in the merchant', PURCHASE('SAMPLE CAFE 482.913'), 'held'],
  ['a code in Tamil digits in the merchant', PURCHASE('SAMPLE CAFE ௦௦௦௦௦௦'), 'held'],
  ['a code after the card', PURCHASE('SAMPLE CAFE COLOMBO 05 LK', '. 000000'), 'held'],
  [
    'a code in the ATM location',
    'Withdrawal at SAMPLE ATM 482913 LK for LKR 5,000.00 on 22/11/26 05:03 PM from card ending #1234.',
    'held',
  ],
  [
    'a code as the receipt token',
    'Withdrawal at CITY OFFICE-1 BR COLOMBO COLK for LKR 5,000.00 on 30/11/26 04:44 PM from card ending #1234. Click link to view the Digital Receipt for Withdrawal performed at ComBank ATMs https://vas.combank.net/rec/000000',
    'held',
  ],
  [
    'a code in the credit channel',
    'Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING 482913',
    'held',
  ],
  [
    'a code as the credited account',
    'Credit for Rs. 5,000.00 to 000000 at 20:57 at DIGITAL BANKING DIVISION',
    'ignored',
  ],

  // --- No money moved: nothing to ask, stored masked and counted.
  [
    'a code in a declined merchant',
    'Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE 482913 LK on 28/11/26 12:43 PM. Please check your balance and try again.',
    'ignored',
  ],
  [
    'a code in a cancelled merchant',
    'YOUR TRANSACTION AT SAMPLE 482913 ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.',
    'ignored',
  ],
  [
    'a notice with no amount',
    'Dear Cardholder, your new card ending #1234 is on its way. Ref 482913',
    'ignored',
  ],

  // --- One-time codes: dropped before anything is stored.
  ['the documented login OTP', COMBANK_SAMPLES.otpLogin, 'otp'],
  ['the documented merchant OTP', COMBANK_SAMPLES.otpMerchant, 'otp'],
];

/** The rows whose text is stored masked: held and unread. */
const MASKED_ROWS = ROWS.filter((row) => row[2] === 'held' || row[2] === 'ignored');

/** The text as stored when its parser cannot read it, and what of it lies outside its figure. */
function outsideFigure(text: string): string {
  const figure = readComBankOpening(sms(text))?.figure ?? null;
  const body = maskedSmsBody(text, figure);
  return figure === null ? body : body.slice(0, figure.start) + body.slice(figure.end);
}

describe('combank’s route: read whole, else held or unread, masked (D-140)', () => {
  it.each(ROWS)('%s', (_name, text, expected) => {
    expect(outcome(text)).toBe(expected);
  });

  it.each(MASKED_ROWS)('%s: stored with no digit outside the opening’s figure', (_name, text) => {
    expect(outsideFigure(text)).not.toMatch(/\p{N}/u);
  });
});
