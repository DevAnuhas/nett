import { describe, expect, it } from 'vitest';
import { array, assert, boolean, constantFrom, pre, property, string, tuple } from 'fast-check';
import { isOtp } from '../../src/parsers/index.ts';
import { isMoneyAlertWithOtpWarningOnly } from '../../src/parsers/otp.ts';

const COMBANK_OTP_LOGIN =
  'Please use the following OTP: 000000 to complete your Interactive Statement login. DO NOT share this code with anyone.';
const COMBANK_OTP_MERCHANT =
  "Dear Cardholder, please verify the merchant name and transaction amount before entering the One Time Password (OTP). Keep your OTP confidential and do not share it with anyone. Your OTP at Merchant 'SAMPLE TELCO PLC' for LKR 4,000.00 is 000000";
const SAMPATH_DEBIT =
  'LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01\nTo Inq Call 0112303050\nGet protected -Do not Share OTP';

/** Renders a phrase with per-character casing chosen by `upper` (cycled). */
function caseVariant(phrase: string, upper: readonly boolean[]): string {
  return Array.from({ length: phrase.length }, (_, i) => {
    const ch = phrase.charAt(i);
    return upper[i % upper.length] === true ? ch.toUpperCase() : ch.toLowerCase();
  }).join('');
}

describe('isOtp: the two ComBank samples', () => {
  it('flags the login OTP', () => {
    expect(isOtp(COMBANK_OTP_LOGIN)).toBe(true);
  });
  it('flags the merchant OTP', () => {
    expect(isOtp(COMBANK_OTP_MERCHANT)).toBe(true);
  });
});

describe('isOtp: variants', () => {
  it.each([
    'Your otp is 123456',
    'OTP:123456',
    'OTP000000 is valid for 5 minutes',
    '123456 is your OTP.',
    'Your OTPs for today',
    'Use O.T.P 123456',
    'Use O T P 123456',
    'Your One-Time Password is 123456',
    'Your one time  password is 123456',
    'ONE TIME PASSWORD: 123456',
    'Your onetimepassword is 123456',
    'one-time-passcode 123456',
    'Your one time PIN is 1234',
    'Your one-time code is 1234',
    'Verification code: 123456',
    'Your VERIFICATION CODE is 123456',
    'Your passcode is 123456',
    'Your ＯＴＰ is 123456',
    'Your O​TP is 123456',
    'Your\nOTP\nis 123456',
    'Your Sampath Vishwa login code is 123456\nGet protected -Do not Share OTP',
    'LKR 4,000.00 debited from AC **0001. Your OTP is 123456. Do not share OTP',
    'LKR 4,000.00 debited from AC **0001 verification code 123456\nGet protected -Do not Share OTP',
    'Enter 000000 to approve the payment of LKR 5,000.00 at SAMPLE STORE.',
    'Use 000000 to confirm your new payee.',
  ])('flags %j', (text) => {
    expect(isOtp(text)).toBe(true);
  });
});

describe('isOtp: money alerts are not OTPs', () => {
  it.each([
    'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.',
    'Withdrawal at OTHERBANK OLD ROAD R LK for LKR 5,000.00 on 22/11/26 05:03 PM from card ending #1234.',
    'Credit for Rs. 5,000.00 to 8000000001 at 20:57 at DIGITAL BANKING DIVISION',
    'YOUR TRANSACTION AT SAMPLE FOOD DELIVERY ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.',
    'Purchase at SAMPLE HOTPOT COLOMBO 03 LK for LKR 1,200.00',
    'Purchase at SAMPLE SPOT CAFE LK',
    'Purchase at NOTPAD STORE',
    'Use 2 coupons to save at SAMPLE MART',
    'Enter the draw to win LKR 5,000.00 at SAMPLE STORE',
  ])('passes %j', (text) => {
    expect(isOtp(text)).toBe(false);
  });

  it('passes every Sampath debit even though its footer says "Do not Share OTP"', () => {
    expect(isOtp(SAMPATH_DEBIT)).toBe(false);
    expect(isOtp(SAMPATH_DEBIT.replaceAll('\n', ' '))).toBe(false);
    expect(isOtp(SAMPATH_DEBIT.replaceAll('\n', '\r\n'))).toBe(false);
    expect(isOtp(SAMPATH_DEBIT.replace('Do not Share OTP', 'DO NOT SHARE OTP'))).toBe(false);
    expect(
      isOtp(
        'LKR 5,030.00 debited from AC **0001 via ATM at SAMPLE BANK ATM MAHARAGAMA\n22/11/2026 18:10:05\nTo Inq Call 0112303050\nGet protected -Do not Share OTP',
      ),
    ).toBe(false);
  });
});

describe('isOtp: properties', () => {
  const separators = constantFrom(' ', '\n', ':', '(', ')', '.', ',', '-', '1', '"', "'", '\t');

  it('flags any text containing OTP as a word, in any case', () => {
    assert(
      property(
        tuple(string(), separators, separators, string(), array(boolean(), { minLength: 1, maxLength: 3 })),
        ([prefix, left, right, suffix, mask]) => {
          const text = `${prefix}${left}${caseVariant('otp', mask)}${right}${suffix}`;
          // The single documented exception: a money-moved alert whose only OTP mention is the
          // bank's "do not share OTP" footer (Sampath). Random strings essentially never form one.
          pre(!isMoneyAlertWithOtpWarningOnly(text));
          expect(isOtp(text)).toBe(true);
        },
      ),
    );
  });

  it('flags any text containing "one time password" with any case, spacing or hyphens', () => {
    const joiner = constantFrom(' ', '  ', '-', '', '\n', ' - ');
    assert(
      property(
        tuple(string(), string(), joiner, joiner, array(boolean(), { minLength: 1, maxLength: 24 })),
        ([prefix, suffix, j1, j2, mask]) => {
          const phrase = caseVariant(`one${j1}time${j2}password`, mask);
          expect(isOtp(`${prefix} ${phrase} ${suffix}`)).toBe(true);
        },
      ),
    );
  });

  it('never throws on arbitrary input', () => {
    assert(
      property(string({ unit: 'binary' }), (s) => {
        expect(isOtp(s)).toBeTypeOf('boolean');
      }),
    );
  });
});
