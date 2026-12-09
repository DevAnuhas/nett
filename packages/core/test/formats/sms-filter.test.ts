/**
 * A bound sender's filter (D-132): `isOtp` is its floor, and it reads past a bank's do-not-share
 * warning only on an alert of money that moved with no number standing alone where a code would be.
 * Everyday alert words ('Approval code', 'PIN verified') are not security words in such an alert.
 * And the money figures a message prints. Synthetic texts only; codes are 000000.
 */
import { describe, expect, it } from 'vitest';
import { CREDIT_SMS, FOOTED_CODES, WITHDRAWAL_SMS } from '../../src/formats/fixtures/sms.ts';
import {
  boundSmsDrop,
  hasLooseCode,
  isCodeForEverySender,
  moneyFigures,
  readsAsMoneyMoved,
} from '../../src/formats/sms-filter.ts';
import { isSecurityText, maskSmsExample } from '../../src/formats/sms.ts';
import { isOtp } from '../../src/parsers/otp.ts';

const ALERT = 'Lanka Sample Bank: LKR 1,250.00 debited from A/C XXXX0001 at SAMPLE CAFE.';

describe('a one-time code with a do-not-share warning', () => {
  it.each(FOOTED_CODES)('drops %j on every route, before any lookup, and never learns from it', (text) => {
    expect([isOtp(text), isCodeForEverySender(text), boundSmsDrop(text), maskSmsExample(text)]).toStrictEqual(
      [true, true, 'otp', null],
    );
  });
});

describe('a bound sender’s alert with a do-not-share warning', () => {
  it.each([
    'Never share your OTP/PIN with anyone.',
    'Get protected -Do not Share OTP',
    'Do not share your PIN or OTP with anyone.',
    'Never disclose your password, PIN and OTP.',
  ])('keeps an alert ending %j, and learns from it', (footer) => {
    const text = `${ALERT} ${footer}`;
    expect([
      isOtp(text),
      isCodeForEverySender(text),
      boundSmsDrop(text),
      maskSmsExample(text) === null,
    ]).toStrictEqual([true, false, null, false]);
  });

  it('reads a card, an account, a date, a year after its month and a time as no code', () => {
    const text =
      'Your card ending #4321 was used for LKR 640.00 at SAMPLE BAKERY on 14 Nov 2026 at 10:15 (A/C XXXX0001, 14/11/2026). Never share your OTP.';
    expect(boundSmsDrop(text)).toBeNull();
  });

  it.each([
    ['a number in brackets', `${ALERT} (000000) Never share your OTP.`],
    ['a number at the start', `000000 ${ALERT} Never share your OTP.`],
  ])('drops one with %s standing alone as security, so it is counted, never stored', (_name, text) => {
    expect([isCodeForEverySender(text), boundSmsDrop(text)]).toStrictEqual([false, 'security']);
  });

  it.each([
    ['in two groups', `${ALERT} 000 000. Never share your OTP.`],
    ['in two groups at the very end', `${ALERT} Never share your OTP. 000 000`],
    ['in two parts joined by a dash', `${ALERT} 000-000. Never share your OTP.`],
    ['shaped like a date that is none', `${ALERT} 12-34-56. Never share your OTP.`],
    ['in three groups of zeros', `${ALERT} 00 00 00. Never share your OTP.`],
    ['after a card its label names', `${ALERT} Card 1234 000000. Never share your OTP.`],
    ['after a card its mask names', `${ALERT} **** 0001 000000. Never share your OTP.`],
    ['after an account its label names', `${ALERT} A/C 0001 000000. Never share your OTP.`],
    ['glued to a letter by a dash', `${ALERT} G-000000. Never share your OTP.`],
    ['with a dash after it', `${ALERT} 000000- Never share your OTP.`],
    ['in Tamil digits', `${ALERT} ௦௦௦௦௦௦ Never share your OTP.`],
    ['before a currency code', `${ALERT} 000000 CAD. Never share your OTP.`],
  ])('drops one with a code %s as security', (_name, text) => {
    expect(boundSmsDrop(text)).toBe('security');
  });

  it.each([
    ['a date with dashes', '14-11-2026'],
    ['a date with its month named', '14-Nov-2026'],
    ['a date year first', '2026-11-14'],
    ['a date month first', '11/14/2026'],
    ['a short date with its month in capitals', '14-NOV-26'],
    ['a date run together', '14NOV26'],
    ['a date in groups', '14 11 26'],
    ['a dashed card mask', 'XXXX-XXXX-XXXX-1234'],
    ['a short dashed mask', '****-1234'],
    ['a labelled account glued to its mask', 'A/C:XXXX0001'],
    ['an account after its label and a hash', 'AC#0001'],
    ['an account after dots', '...0001'],
    ['an account a space after its label', 'A/C 0001'],
    ['a card a space after its mask', '**** 0001'],
    ['a card after "ending"', 'card ending 4321'],
    ['a reference after its label', 'Ref 000111'],
    ['a reference after "Ref No:"', 'Ref No: 000111'],
  ])('keeps an alert that prints %s (%s): it is no code', (_name, words) => {
    expect(boundSmsDrop(`${ALERT} On ${words}. Never share your OTP.`)).toBeNull();
  });

  it.each([
    ['the sample bank’s credit', CREDIT_SMS],
    ['the sample bank’s withdrawal', WITHDRAWAL_SMS],
    ['an alert with a reference after its label', `${ALERT} Ref 000111.`],
  ])('keeps %s with a footer', (_name, text) => {
    expect(boundSmsDrop(`${text} Never share your OTP.`)).toBeNull();
  });

  it('reads digits of any form as digits: superscript and circled ones are a code too', () => {
    expect([hasLooseCode('SAMPLE ¹²³⁴⁵⁶ end'), hasLooseCode('SAMPLE ①②③④⑤⑥ end')]).toStrictEqual([
      true,
      true,
    ]);
  });

  it('drops a warning on anything but money that moved as a code', () => {
    expect(boundSmsDrop('Your Lanka Sample Bank statement is ready. Never share your OTP.')).toBe('otp');
  });

  it('drops an alert whose code words are not only its warning as a code', () => {
    expect(boundSmsDrop(`${ALERT} Your OTP is 000000. Never share your OTP.`)).toBe('otp');
  });
});

describe('hardening: labels, asking words, groups, dates and the money clause (D-132)', () => {
  const FOOTER = 'Never share your OTP.';

  it.each(['card', 'account', 'number', 'ending', 'id'])(
    'never lets a label that ended a sentence name the next number: "%s." then a code',
    (label) => {
      const text = `Lanka Sample Bank: LKR 1,250.00 debited from your ${label}. 000000 ${FOOTER}`;
      expect(boundSmsDrop(text)).toBe('security');
    },
  );

  it.each(['No. 000111', 'Ref. 000111', 'Acct. 000111', 'A/C. 0001'])(
    'still lets an abbreviation name the number after it: %j',
    (words) => {
      expect(boundSmsDrop(`${ALERT} ${words} ${FOOTER}`)).toBeNull();
    },
  );

  it.each([
    ['"will be"', 'The amount will be shown on your statement.'],
    ['"use"', 'Use your card safely.'],
    ['"valid"', 'Card valid until 12/28.'],
    ['"expiry"', 'Expiry 12/28.'],
    ['a leftover "do not share"', 'Do not share your card details.'],
  ])('keeps a footed alert with %s and no number its label names', (_name, words) => {
    expect(boundSmsDrop(`${ALERT} ${words} ${FOOTER}`)).toBeNull();
  });

  it.each([
    ['an account in equal groups after its label', 'Credited to A/C 1234 5678 9012.'],
    ['a 24-hour time after a labelled card', 'Card ending 4321 1430.'],
    ['a dotted time past noon', 'At 14.30.45.'],
    ['a date in Arabic-Indic digits', 'On ١٤-١١-٢٠٢٦.'],
  ])('keeps a footed alert with %s: no code', (_name, words) => {
    expect(boundSmsDrop(`${ALERT} ${words} ${FOOTER}`)).toBeNull();
  });

  it.each([
    ['a month out of range', '2026-13-45'],
    ['a year of three digits', '14-11-202'],
  ])('reads a date shape with %s as a code', (_name, words) => {
    expect(boundSmsDrop(`${ALERT} ${words}. ${FOOTER}`)).toBe('security');
  });

  it('reads past an approval code only beside its money: a word long before it does not count', () => {
    expect(
      boundSmsDrop(
        'We have received your transfer request for SAMPLE PERSON from A/C XXXX0001, approval code 000000 for LKR 5,000.00.',
      ),
    ).toBe('security');
  });

  it('drops a message that asks you to use a number, footer or not', () => {
    expect(boundSmsDrop('Use ID 000000 to approve your LKR 5,000.00 purchase at SAMPLE STORE.')).toBe(
      'security',
    );
  });

  it.each([
    ['asking words and no number', `${ALERT} Your statement will be ready soon.`],
    ['a labelled reference and no asking words', CREDIT_SMS],
  ])('keeps an alert with no footer and %s', (_name, text) => {
    expect(boundSmsDrop(text)).toBeNull();
  });
});

describe('everyday alert words are not security words in an alert of money that moved', () => {
  it.each([
    'Auth code 123456.',
    'Approval Code: 123456.',
    'Authorization code A1B2C3.',
    'PIN verified.',
    'Verified by Visa.',
  ])('keeps an alert carrying %j, and drops the words alone as security', (words) => {
    expect([boundSmsDrop(`${ALERT} ${words}`), boundSmsDrop(`Lanka Sample Bank: ${words}`)]).toStrictEqual([
      null,
      'security',
    ]);
  });

  it('drops an approval code for money that has not moved yet', () => {
    expect(boundSmsDrop('Authorization code 000000 for LKR 5,000.00 purchase at SAMPLE STORE.')).toBe(
      'security',
    );
  });

  it.each(['valid for 5 minutes', 'expires in 5 minutes', 'to confirm', 'to approve', 'use it at the till'])(
    'drops an approval code beside %j, even in an alert of money that moved',
    (words) => {
      expect(boundSmsDrop(`${ALERT} Approval code 123456 ${words}.`)).toBe('security');
    },
  );

  it.each([
    'Approval code 000000 to be used for LKR 5,000.00 purchase at SAMPLE STORE.',
    'You have received an approval code 000000 for LKR 5,000.00 at SAMPLE STORE.',
  ])('drops an approval code for money that is still to move: %j', (text) => {
    expect(boundSmsDrop(text)).toBe('security');
  });

  it.each([
    'Use ID 000000 to approve your LKR 5,000.00 purchase at SAMPLE STORE. Never share your OTP.',
    'LKR 5,000.00 purchase at SAMPLE STORE. Txn ID 000000 to confirm. Never share your OTP.',
    'LKR 5,000.00 debited from A/C XXXX0001. Your reference 000000 — do not share. Never share your OTP/PIN with anyone.',
  ])('drops a footed alert that asks for the number its label names: %j', (text) => {
    expect(boundSmsDrop(text)).toBe('security');
  });

  it('reads past an approval code only beside the money it says moved, in the same clause', () => {
    expect(
      boundSmsDrop(
        'We received your request. Approval code 000000 for LKR 5,000.00 transfer to SAMPLE PERSON.',
      ),
    ).toBe('security');
  });

  it('still drops an alert that asks for a code in those words', () => {
    expect(boundSmsDrop(`${ALERT} Your auth code is 123456.`)).toBe('security');
  });

  it('says a message is a security message exactly when the filter drops it', () => {
    expect([isSecurityText(ALERT), isSecurityText('Your card ending 4321 has been blocked.')]).toStrictEqual([
      false,
      true,
    ]);
  });
});

describe('money that moved', () => {
  it('reads a figure printed before its currency code, without cents', () => {
    expect(readsAsMoneyMoved('5000 LKR debited from A/C XXXX0001')).toBe(true);
  });
});

describe('the money figures a message prints', () => {
  it.each([
    ['LKR 2500.00 debited. Avl Bal LKR 45000.00', 2],
    ['LKR 2,500 debited. Avl Bal LKR 45,000', 2],
    ['Rs.500 paid, Rs 1,250.50 left', 2],
    ['USD 12.00 (Rs 3,600.00) spent', 2],
    ['LKR2,500.00 debited', 1],
    ['500.00 LKR debited', 1],
    ['5000 LKR debited', 1],
    ['1,25,000.00 LKR credited', 1],
    ['Card #4321 used for 1250 at SAMPLE CAFE, ref 000111', 0],
    ['PIN 1234 for 5000 points', 0],
  ])('%j prints %i', (text, figures) => {
    expect(moneyFigures(text)).toHaveLength(figures);
  });
});
