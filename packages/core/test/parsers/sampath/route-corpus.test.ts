/**
 * Sampath's own sender, end to end in core (D-139): what each shape becomes once the floor has run.
 * `otp` is dropped before anything is stored; `read` is booked as the alert its parser reads; `held`
 * is stored masked and asked with its opening's amount; `ignored` is stored masked and counted. A
 * number out of place is never `read`, and nothing `held` or `ignored` keeps a digit but the
 * opening's figure. The server's wiring of the same steps is pinned by its DB tests
 * (`ingest-sampath-exact.test.ts`). Synthetic texts only; codes are 000000.
 */
import { describe, expect, it } from 'vitest';
import { smsDropFor } from '../../../src/formats/sms-filter.ts';
import { maskedSmsBody } from '../../../src/formats/stored-sms.ts';
import { parseSampathSms, readSampathOpening } from '../../../src/parsers/banks/sampath/sms.ts';
import {
  SAMPATH_FOOTER,
  SAMPATH_SAMPLES,
  SAMPATH_SENDER,
} from '../../../src/parsers/banks/sampath/fixtures/sms.ts';
import type { SmsInput } from '../../../src/types.ts';

type Outcome = 'otp' | 'read' | 'held' | 'ignored';

function sms(text: string): SmsInput {
  return { text, sender: SAMPATH_SENDER, receivedAt: '2026-11-26T14:15:00+05:30', timeZone: 'Asia/Colombo' };
}

/** What Sampath's route does with a text: the floor, then the parser, then the opening. */
function outcome(text: string): Outcome {
  if (smsDropFor(text, { bound: false }) === 'otp') return 'otp';
  if (parseSampathSms(sms(text)).type !== 'unrecognised') return 'read';
  return readSampathOpening(sms(text)) === null ? 'ignored' : 'held';
}

const POS = 'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001';
const STAMP = '26/11/2026 14:14:01';
const OPENS = 'LKR 5,000.00 debited from A/C XXXX0001';
const OTP = 'Never share your OTP.';

const ROWS: readonly (readonly [string, string, Outcome])[] = [
  // --- The documented alerts: read.
  ...Object.entries(SAMPATH_SAMPLES).map(
    ([name, text]) => [`the documented ${name} alert`, text, 'read'] as const,
  ),

  // --- A code anywhere in an alert: held, never read.
  ['a code after the time', `${POS}\n${STAMP} 000000\n${SAMPATH_FOOTER}`, 'held'],
  ['a code on its own line after the time', `${POS}\n${STAMP}\n000000\n${SAMPATH_FOOTER}`, 'held'],
  [
    'a code after the inquiry number',
    `${POS}\n${STAMP}\nTo Inq Call 0112303050 000000\nGet protected -Do not Share OTP`,
    'held',
  ],
  ['a code after the footer', `${POS}\n${STAMP}\n${SAMPATH_FOOTER} 000000`, 'held'],
  ['a labelled code after the time', `${POS}\n${STAMP} Ref 000000\n${SAMPATH_FOOTER}`, 'held'],
  ['a code before the date', `${POS} 000000\n${STAMP}\n${SAMPATH_FOOTER}`, 'held'],
  [
    'a code as the eCom reference',
    `LKR 300.00 debited from AC **0001 for eCom PAYPAL 000000\n12/11/2026 10:31:44\n${SAMPATH_FOOTER}`,
    'held',
  ],
  [
    'a code in the ATM location',
    `LKR 5,030.00 debited from AC **0001 via ATM at SAMPLE ATM 000000\n22/11/2026 18:10:05\n${SAMPATH_FOOTER}`,
    'held',
  ],
  [
    'a code as the funds reference',
    `LKR 15,000.00 debited from AC **0001 for Funds Transfer 000000\n05/11/2026 09:00:12\n${SAMPATH_FOOTER}`,
    'held',
  ],
  ['a code after the time, no footer', `${POS}\n${STAMP} 000000\nTo Inq Call 0112303050`, 'held'],

  [
    'a code in groups in the merchant',
    'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 482 913 40000001\n26/11/2026 14:14:01',
    'held',
  ],
  [
    'a dotted code in the merchant',
    'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 482.913 40000001\n26/11/2026 14:14:01',
    'held',
  ],
  [
    'a code in Sinhala digits in the merchant',
    'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE ෦෦෦෦෦෦ 40000001\n26/11/2026 14:14:01',
    'held',
  ],
  [
    'a code in groups as the transfer note',
    'LKR 15,000.00 debited from AC **0001 for Funds Transfer 482 913\n05/11/2026 09:00:12',
    'held',
  ],
  [
    'a reference in place of the figure',
    'REF 482913 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01',
    'ignored',
  ],

  // --- The footed shape isOtp forgives, with a code-shaped number: held.
  ['glued after the mask with a full stop', `${OPENS}.000000 ${OTP}`, 'held'],
  ['glued after the mask with a comma', `${OPENS},000000 ${OTP}`, 'held'],
  ['glued after the mask in brackets', `${OPENS}(000000) ${OTP}`, 'held'],
  ['glued after the time', `${OPENS} at 10:15.000000 ${OTP}`, 'held'],
  ['after a line break', `${OPENS}\n000000\n${OTP}`, 'held'],
  ['after Ref', `${OPENS} Ref 000000 ${OTP}`, 'held'],
  ['after ID', `${OPENS} ID 000000 ${OTP}`, 'held'],
  ['after Txn', `${OPENS} Txn 000000 ${OTP}`, 'held'],
  ['as a time after a card', `${OPENS} card ending 4321 0930 ${OTP}`, 'held'],
  ['dotted', `${OPENS} 000.000 ${OTP}`, 'held'],
  ['after a hash', `${OPENS} #000000 ${OTP}`, 'held'],
  ['in groups', `${OPENS} 12 05 26 ${OTP}`, 'held'],
  ['letters and digits', `${OPENS} A1B2C3 ${OTP}`, 'held'],
  ['in brackets in a sentence', `${OPENS}. Your number (000000). ${OTP}`, 'held'],

  // --- Code words isOtp does not know, after an alert's opening: held, never read.
  ['Sinhala one-time-password words', `${OPENS}. ඔබගේ එක් වරක් මුරපදය 000000.`, 'held'],
  ['Tamil one-time-password words', `${OPENS}. ஒருமுறை கடவுச்சொல் 000000.`, 'held'],
  ['a secret after the opening', `${OPENS}. Secret 000000`, 'held'],
  ['pending approval', `${OPENS} pending approval 000000`, 'held'],
  ['an approval valid for minutes', `${OPENS} at 10:15. Approval 000000 valid 5 mins`, 'held'],

  // --- Alerts in another shape: held with their amount, or unread when it does not read.
  ['a balance line', `LKR 1,250.00 debited from A/C XXXX0001.\nAvl Bal LKR 23,456.78\n${OTP}`, 'held'],
  [
    'a card-details warning',
    'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001. Never share your card details.',
    'held',
  ],
  [
    'a credit with a reference',
    'LKR 1,250.00 credited to A/C XXXX0001. Ref 000111. Never disclose your card details to anyone.',
    'held',
  ],
  [
    'a lakh amount, which Sampath never prints',
    'LKR 1,25,000.00 credited to A/C XXXX0001 on 14/11/2026.',
    'ignored',
  ],
  ['a notice with no amount', `Sampath Bank: your statement is ready. ${STAMP}`, 'ignored'],

  // --- One-time codes: dropped before anything is stored.
  ['a login OTP with the footer', `Your Sampath Vishwa login OTP is 000000\n${SAMPATH_FOOTER}`, 'otp'],
  ['an OTP inside an alert', `${OPENS}. Your OTP is 000000. ${OTP}`, 'otp'],
];

/** The rows whose text is stored masked: held and unread. */
const MASKED_ROWS = ROWS.filter((row) => row[2] === 'held' || row[2] === 'ignored');

/** The text as stored when its parser cannot read it: masked but the opening's figure. */
function storedText(text: string): { kept: number; body: string } {
  const figure = readSampathOpening(sms(text))?.figure ?? null;
  return { kept: figure?.end ?? 0, body: maskedSmsBody(text, figure) };
}

describe('sampath’s route: read exactly, else held or unread, masked (D-139)', () => {
  it.each(ROWS)('%s', (_name, text, expected) => {
    expect(outcome(text)).toBe(expected);
  });

  it.each(MASKED_ROWS)('%s: stored with no digit but the opening figure', (_name, text) => {
    const { kept, body } = storedText(text);
    expect(body.slice(kept)).not.toMatch(/\p{N}/u);
    expect(body).not.toContain('000000');
  });
});
