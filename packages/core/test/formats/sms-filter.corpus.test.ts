/**
 * The bound-sender filter's corpus (D-132): one table of message shapes from every review of #122
 * and #132, real-style alerts of plug-in banks, and code shapes with and without a footer, each with
 * what the bound route and every other route do with it. Every row passes through `smsDropFor`,
 * the one decision the server uses (`senderDrop`). A fix adds rows; a row is removed only with a
 * reason in its commit. Synthetic texts only; codes are 000000 or obvious placeholders.
 *
 * Outcomes: null is kept (stored), 'security' is dropped and counted, 'otp' is dropped as a code.
 * The other routes (no sender, a contact's name, a plug-in bank's sender) drop what `isOtp` drops.
 */
import { describe, expect, it } from 'vitest';
import { CREDIT_SMS, FOOTED_CODES, PURCHASE_SMS, WITHDRAWAL_SMS } from '../../src/formats/fixtures/sms.ts';
import { isCodeForEverySender, smsDropFor } from '../../src/formats/sms-filter.ts';
import { COMBANK_SAMPLES } from '../../src/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES } from '../../src/parsers/banks/sampath/fixtures/sms.ts';

type Outcome = 'otp' | 'security' | null;

/** [what it is, the text, the bound route, every other route]. */
type Row = readonly [string, string, Outcome, Outcome];

const ALERT = 'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE.';
/** The zero of a digit block that touches the block before it (U+116D0–U+116D9, U+116DA–U+116E3). */
const TOUCHING_ZERO = 71_386; // U+116DA

/** A date written in that second block's digits. */
function inTouchingDigits(ascii: string): string {
  return ascii.replaceAll(/\d/gu, (d) => String.fromCodePoint(TOUCHING_ZERO + Number(d)));
}
const F = 'Never share your OTP.';
const BANK = 'Lanka Sample Bank: LKR 1,250.00 debited from';

const ROWS: readonly Row[] = [
  // --- #122 round 2 (B1): one-time codes with a do-not-share warning, every route.
  ...FOOTED_CODES.map((code): Row => [`a footed code: ${code}`, code, 'otp', 'otp']),
  ['a code with its OTP word', `${ALERT} Your OTP is 000000. ${F}`, 'otp', 'otp'],
  ['a warning on no money', `Your Lanka Sample Bank statement is ready. ${F}`, 'otp', 'otp'],

  // --- Footed alerts of money that moved: kept from a bound sender.
  ['an alert with an OTP/PIN footer', `${ALERT} Never share your OTP/PIN with anyone.`, null, 'otp'],
  ['an alert with Sampath’s footer', `${ALERT} Get protected -Do not Share OTP`, null, 'otp'],
  ['an alert with a PIN or OTP footer', `${ALERT} Do not share your PIN or OTP with anyone.`, null, 'otp'],
  ['an alert with a listed footer', `${ALERT} Never disclose your password, PIN and OTP.`, null, 'otp'],
  ['the sample credit, footed', `${CREDIT_SMS} ${F}`, null, 'otp'],
  ['the sample withdrawal, footed', `${WITHDRAWAL_SMS} ${F}`, null, 'otp'],
  ['the sample purchase, footed', `${PURCHASE_SMS} ${F}`, null, 'otp'],

  // --- Codes standing alone in a footed alert (#122 rounds 2–5, #132 round 1).
  ['a bare code', `${ALERT} 123456 ${F}`, 'security', 'otp'],
  ['a code in brackets', `${ALERT} (000000) ${F}`, 'security', 'otp'],
  ['a code first', `000000 ${ALERT} ${F}`, 'security', 'otp'],
  ['a code in two groups', `${ALERT} 000 000. ${F}`, 'security', 'otp'],
  ['a code in groups at the end', `${ALERT} ${F} 000 000`, 'security', 'otp'],
  ['a code in two dashed parts', `${ALERT} 000-000. ${F}`, 'security', 'otp'],
  ['a date shape that is none', `${ALERT} 12-34-56. ${F}`, 'security', 'otp'],
  ['three groups of zeros', `${ALERT} 00 00 00. ${F}`, 'security', 'otp'],
  ['a code glued to a letter', `${ALERT} G-000000. ${F}`, 'security', 'otp'],
  ['a code with a dash after it', `${ALERT} 000000- ${F}`, 'security', 'otp'],
  ['a code in Tamil digits', `${ALERT} ௦௦௦௦௦௦ ${F}`, 'security', 'otp'],
  ['a code before a currency code', `${ALERT} 000000 CAD. ${F}`, 'security', 'otp'],
  ['a code in superscript digits', `${ALERT} ¹²³⁴⁵⁶ ${F}`, 'security', 'otp'],
  ['a month out of range', `${ALERT} 2026-13-45. ${F}`, 'security', 'otp'],
  ['a year of three digits', `${ALERT} 14-11-202. ${F}`, 'security', 'otp'],
  ['a dotted time out of range', `${ALERT} At 25.61.00. ${F}`, 'security', 'otp'],

  // --- Numbers a label or mask names, and dates and times: kept (footed).
  ['a date with dashes', `${ALERT} On 14-11-2026. ${F}`, null, 'otp'],
  ['a date named', `${ALERT} On 14-Nov-2026. ${F}`, null, 'otp'],
  ['a date year first', `${ALERT} On 2026-11-14. ${F}`, null, 'otp'],
  ['a date month first', `${ALERT} On 11/14/2026. ${F}`, null, 'otp'],
  ['a short date in capitals', `${ALERT} On 14-NOV-26. ${F}`, null, 'otp'],
  ['a date run together', `${ALERT} On 14NOV26. ${F}`, null, 'otp'],
  ['a date in groups', `${ALERT} On 14 11 26. ${F}`, null, 'otp'],
  ['a date in Arabic-Indic digits', `${ALERT} On ١٤-١١-٢٠٢٦. ${F}`, null, 'otp'],
  ['a date in Tamil digits', `${ALERT} On ௧௪-௧௧-௨௦௨௬. ${F}`, null, 'otp'],
  [
    'a date in a digit block that touches another',
    `${ALERT} On ${inTouchingDigits('14-11-2026')}. ${F}`,
    null,
    'otp',
  ],
  ['a date with its Sinhala month', `${ALERT} On 14 නොවැම්බර් 2026. ${F}`, null, 'otp'],
  ['a dashed date with its Sinhala month', `${ALERT} On 14-නොවැම්බර්-2026. ${F}`, null, 'otp'],
  ['a dashed date with its Tamil month', `${ALERT} On 14-நவம்பர்-2026. ${F}`, null, 'otp'],
  ['a time in Tamil digits', `${ALERT} At ௧௪:௩௦. ${F}`, null, 'otp'],
  ['a dotted time past noon', `${ALERT} At 14.30.45. ${F}`, null, 'otp'],
  ['a dashed card mask', `${ALERT} On XXXX-XXXX-XXXX-1234. ${F}`, null, 'otp'],
  ['a short dashed mask', `${ALERT} On ****-1234. ${F}`, null, 'otp'],
  ['an account glued to its label', `${ALERT} On A/C:XXXX0001. ${F}`, null, 'otp'],
  ['an account after a hash', `${ALERT} On AC#0001. ${F}`, null, 'otp'],
  ['an account after dots', `${ALERT} On ...0001. ${F}`, null, 'otp'],
  ['an account after its label', `${ALERT} On A/C 0001. ${F}`, null, 'otp'],
  ['a card after its mask', `${ALERT} On **** 0001. ${F}`, null, 'otp'],
  ['a card after "ending"', `${ALERT} On card ending 4321. ${F}`, null, 'otp'],
  ['a card after "ending with"', `${ALERT} On card ending with 4321. ${F}`, null, 'otp'],
  ['a reference after its label', `${ALERT} Ref 000111. ${F}`, null, 'otp'],
  ['a reference after "Ref No:"', `${ALERT} Ref No: 000111. ${F}`, null, 'otp'],
  ['an abbreviation "No."', `${ALERT} No. 000111 ${F}`, null, 'otp'],
  ['an abbreviation "Ref."', `${ALERT} Ref. 000111 ${F}`, null, 'otp'],
  ['an abbreviation "Acct."', `${ALERT} Acct. 000111 ${F}`, null, 'otp'],
  ['an abbreviation "A/C."', `${ALERT} A/C. 0001 ${F}`, null, 'otp'],
  ['an account in three equal groups', `${ALERT} Credited to A/C 1234 5678 9012. ${F}`, null, 'otp'],
  ['a time after a labelled card', `${ALERT} Card ending 4321 1430. ${F}`, null, 'otp'],
  [
    'a lakh amount',
    'Lanka Sample Bank: LKR 1,25,000.00 credited to A/C XXXX0001. Never share your OTP.',
    null,
    'otp',
  ],

  // --- A label names one number, in its sentence (#122 round 5, #132 rounds 1–2).
  ['a second number after a card', `${ALERT} Card 1234 000000. ${F}`, 'security', 'otp'],
  ['a second number after a mask', `${ALERT} **** 0001 000000. ${F}`, 'security', 'otp'],
  ['a second number after an account', `${ALERT} A/C 0001 000000. ${F}`, 'security', 'otp'],
  ['two groups after an account', `${ALERT} A/C 0001 0000. ${F}`, 'security', 'otp'],
  ['two groups after "Acct"', `${ALERT} Acct 0001 0000. ${F}`, 'security', 'otp'],
  ['an account then four digits', `${ALERT} A/C 1234 0000. ${F}`, 'security', 'otp'],
  ['two equal six-digit groups', `${ALERT} A/C 000000 000000. ${F}`, 'security', 'otp'],
  ['a time out of range after a card', `${ALERT} Card ending 4321 2400. ${F}`, 'security', 'otp'],
  ['a code after a card’s sentence', `${BANK} card ending 4321. 1430 ${F}`, 'security', 'otp'],
  ['a code after an account’s sentence', `${ALERT} A/C 123456. 000000 ${F}`, 'security', 'otp'],
  ['four digits after an account’s sentence', `${ALERT} A/C 0001. 0000 ${F}`, 'security', 'otp'],
  ...['card', 'account', 'number', 'ending', 'id'].map((label): Row => [
    `a label that ended its sentence: ${label}`,
    `${BANK} your ${label}. 000000 ${F}`,
    'security',
    'otp',
  ]),
  ['a label before a comma', `${BANK} your card, 000000 ${F}`, 'security', 'otp'],
  ['a label before a line break', `${BANK} your card\n000000\n${F}`, 'security', 'otp'],
  ['a time after a card’s comma', `${BANK} card ending 4321, 1430 ${F}`, 'security', 'otp'],
  ['a dotted reference (glued)', `${ALERT} Ref.No. 000111 ${F}`, 'security', 'otp'],

  // --- Asking words (#122 round 5, #132 rounds 1–2).
  [
    'use an ID to approve, footed',
    `Use ID 000000 to approve your LKR 5,000.00 purchase at SAMPLE STORE. ${F}`,
    'security',
    'otp',
  ],
  [
    'a transaction ID to confirm, footed',
    `LKR 5,000.00 purchase at SAMPLE STORE. Txn ID 000000 to confirm. ${F}`,
    'security',
    'otp',
  ],
  [
    'a reference not to share',
    `${BANK} A/C XXXX0001. Your reference 000000 — do not share. Never share your OTP/PIN with anyone.`,
    'security',
    'otp',
  ],
  [
    'use an ID to approve, no footer',
    'Use ID 000000 to approve your LKR 5,000.00 purchase at SAMPLE STORE.',
    'security',
    null,
  ],
  [
    'an approval code valid for minutes',
    `${ALERT} Approval code 123456 valid for 5 minutes.`,
    'security',
    null,
  ],
  ['an approval code that expires', `${ALERT} Approval code 123456 expires in 5 minutes.`, 'security', null],
  ['an approval code to confirm', `${ALERT} Approval code 123456 to confirm.`, 'security', null],
  ['an approval code to use', `${ALERT} Approval code 123456 use it at the till.`, 'security', null],
  [
    'an approval code to be used',
    'Approval code 000000 to be used for LKR 5,000.00 purchase at SAMPLE STORE.',
    'security',
    null,
  ],
  [
    'an approval code received',
    'You have received an approval code 000000 for LKR 5,000.00 at SAMPLE STORE.',
    'security',
    null,
  ],
  [
    'an authorization code for a purchase to come',
    'Authorization code 000000 for LKR 5,000.00 purchase at SAMPLE STORE.',
    'security',
    null,
  ],
  [
    'a request received earlier',
    'We received your request. Approval code 000000 for LKR 5,000.00 transfer to SAMPLE PERSON.',
    'security',
    null,
  ],
  [
    'a long clause received earlier',
    'We have received your transfer request for SAMPLE PERSON from A/C XXXX0001, approval code 000000 for LKR 5,000.00.',
    'security',
    null,
  ],
  ['an auth code asked for', `${ALERT} Your auth code is 123456.`, 'security', null],

  // --- Ordinary words beside a card's or account's own number: kept (#132 round 2).
  ['the sample credit, funds can be used', `${CREDIT_SMS}. Funds can be used immediately.`, null, null],
  [
    'a card used, shown on the statement',
    'Your card ending 4321 was used for LKR 640.00 at SAMPLE BAKERY. The amount will be shown on your statement.',
    null,
    null,
  ],
  [
    'funds will be credited',
    'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at 10:15. Ref 000111. Funds will be credited within 1 hour.',
    null,
    null,
  ],
  [
    'a card valid until',
    'Lanka Sample Bank: LKR 1,250.00 debited from A/C 0001 at SAMPLE CAFE. Card valid until 12/28.',
    null,
    null,
  ],
  [
    'the same, in capitals',
    'YOUR CARD ENDING WITH 1234 WAS USED FOR LKR 1,250.00 AT SAMPLE CAFE. AMOUNT WILL BE SHOWN ON YOUR STATEMENT.',
    null,
    null,
  ],
  ...[
    'Use your card safely.',
    'It is valid for travel.',
    'The amount will be shown on your statement.',
    'Funds can be used now.',
    'Funds must be repaid by the due date.',
  ].flatMap((words): Row[] => [
    [
      `card ending 4321, then: ${words}`,
      `Your card ending 4321 was used for LKR 640.00 at SAMPLE BAKERY. ${words}`,
      null,
      null,
    ],
    [`Ref 000111, then: ${words}`, `${ALERT} Ref 000111. ${words}`, null, null],
    [
      `card ending 4321, footed, then: ${words}`,
      `Your card ending 4321 was used for LKR 640.00 at SAMPLE BAKERY. ${words} ${F}`,
      null,
      'otp',
    ],
    [`Ref 000111, footed, then: ${words}`, `${ALERT} Ref 000111. ${words} ${F}`, null, 'otp'],
  ]),
  [
    'an alert saying "do not share your card details"',
    `${ALERT} Do not share your card details. ${F}`,
    null,
    'otp',
  ],
  ['an alert with "expiry" and a date', `${ALERT} Expiry 12/28. ${F}`, null, 'otp'],
  ['an alert with asking words and no number', `${ALERT} Your statement will be ready soon.`, null, null],

  [
    'a card used, then it expires',
    'Your card ending 4321 was used for LKR 640.00 at SAMPLE BAKERY. It expires on 12/28.',
    null,
    null,
  ],
  [
    'an account that can be used',
    'Lanka Sample Bank: LKR 1,250.00 credited to A/C 0001 and can be used now.',
    null,
    null,
  ],
  [
    'a labelled identifier, then a weak word elsewhere',
    'Lanka Sample Bank: LKR 1,250.00 credited to A/C XXXX0001. Txn ID 00012345. Funds can be used now.',
    null,
    null,
  ],

  // --- Everyday alert words: kept beside money that moved, security alone (#122 round 3).
  ...[
    'Auth code 123456.',
    'Approval Code: 123456.',
    'Authorization code A1B2C3.',
    'PIN verified.',
    'Verified by Visa.',
  ].flatMap((words): Row[] => [
    [`an alert with "${words}"`, `${ALERT} ${words}`, null, null],
    [`"${words}" alone`, `Lanka Sample Bank: ${words}`, 'security', null],
  ]),
  [
    'an approval code after a long purchase clause',
    'Your card ending 4321 has been used at SAMPLE BAKERY NUGEGODA for a purchase of LKR 640.00. Approval code 123456.',
    null,
    null,
  ],

  // --- The footed shape isOtp forgives, now checked for a code (#132 round 2, item 3).
  [
    'a forgiven shape with a code',
    'LKR 5,000.00 debited from A/C XXXX0001. 000000 Never share your OTP.',
    'security',
    null,
  ],
  [
    'a forgiven shape with nothing loose',
    'LKR 5,000.00 debited from A/C XXXX0001. Never share your OTP.',
    null,
    null,
  ],

  // --- No footer: a bare number with no money word beside the money is a code (item 5).
  ['a code for a transfer', '000000 is for your LKR 5,000.00 transfer to SAMPLE PERSON.', 'security', null],
  ['enter a code', 'Enter 000000 for LKR 5,000.00 at SAMPLE STORE.', 'security', null],
  ['approve with a code', 'Approve the LKR 5,000.00 payment to SAMPLE STORE with 000000.', 'security', null],
  ['a TAN', 'Your TAN is 000000.', 'security', null],
  ['a token', 'Your token 000000 for SAMPLE STORE.', 'security', null],
  ['an mPIN', 'Your mPIN is 000000.', 'security', null],
  ['a key', 'Key 000000 for LKR 5,000.00 at SAMPLE STORE.', 'security', null],
  ['reply with a code', 'Reply YES 000000 to approve LKR 5,000.00.', 'security', null],
  ['a code expiring', '000000 for LKR 5,000.00 at SAMPLE STORE. Expiring in 3 minutes.', 'security', null],
  ['a code in groups for a transfer', '000 000 is for your LKR 5,000.00 transfer.', 'security', null],
  [
    'a glued reference, no footer',
    'Lanka Sample Bank: LKR 1,250.00 credited to A/C XXXX0001. Ref FT26318ABC12.',
    null,
    null,
  ],
  ['the sample credit, no footer', CREDIT_SMS, null, null],
  ['the sample withdrawal, no footer', WITHDRAWAL_SMS, null, null],
  ['the sample purchase, no footer', PURCHASE_SMS, null, null],

  // --- Real-style alerts of plug-in banks, as a bound number would send them.
  ...Object.entries(COMBANK_SAMPLES)
    .filter(([name]) => !name.startsWith('otp'))
    .map(([name, text]): Row => [`ComBank ${name}`, text, null, null]),
  [
    'ComBank purchase with its approval code',
    `${COMBANK_SAMPLES.purchaseLkr} Approval code 123456.`,
    null,
    null,
  ],
  [
    'ComBank USD purchase, footed (a masked phone number)',
    `${COMBANK_SAMPLES.purchaseUsd} ${F}`,
    null,
    'otp',
  ],
  ['ComBank login OTP', COMBANK_SAMPLES.otpLogin, 'otp', 'otp'],
  ['ComBank merchant OTP', COMBANK_SAMPLES.otpMerchant, 'otp', 'otp'],
  ['Sampath ATM', SAMPATH_SAMPLES.atm, null, null],
  ['Sampath funds transfer', SAMPATH_SAMPLES.funds, null, null],
  // The documented cost of checking for a code wherever a footer was read past: an 8-digit
  // terminal id under Sampath's footer reads as one (dropped and counted, never on Sampath's own id).
  ['Sampath POS with its terminal id', SAMPATH_SAMPLES.pos, 'security', null],
  ['Sampath eCom with its reference', SAMPATH_SAMPLES.ecom, 'security', null],
  ['Sampath truncated POS', SAMPATH_SAMPLES.truncated, 'security', null],
];

describe('the bound-sender filter’s corpus (D-132)', () => {
  it.each(ROWS)('%s', (_name, text, bound, unbound) => {
    expect([smsDropFor(text, { bound: true }), smsDropFor(text, { bound: false })]).toStrictEqual([
      bound,
      unbound,
    ]);
  });

  it.each(ROWS)('%s: a code for every sender only where both routes drop it as one', (_name, text, bound) => {
    expect(isCodeForEverySender(text)).toBe(bound === 'otp');
  });
});
