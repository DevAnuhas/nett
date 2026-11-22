import { describe, expect, it } from 'vitest';
import { isOtp } from '@nett/core/parsers/index.ts';
import { COMBANK_SAMPLES } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { SAMPATH_SAMPLES } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import demo from '../../../../../packages/core/test/fixtures/scenarios/demo-3-months/sms.json';
import dec from '../../../../../packages/core/test/fixtures/scenarios/two-bank-dec-2026/sms.json';
import nov from '../../../../../packages/core/test/fixtures/scenarios/two-bank-nov-2026/sms.json';
import { shortcutOtpRegExp, SHORTCUT_OTP_PATTERN } from './otp-pattern.ts';

interface Sample {
  source: string;
  text: string;
  otp: boolean;
}

const SAMPLES: Sample[] = [
  ...Object.entries(COMBANK_SAMPLES).map(([key, text]) => ({
    source: `combank.${key}`,
    text,
    otp: key.startsWith('otp'),
  })),
  ...Object.entries(SAMPATH_SAMPLES).map(([key, text]) => ({ source: `sampath.${key}`, text, otp: false })),
  // Every scenario that ships SMS (the held-import scenarios are statements only).
  ...[nov, dec, demo].flatMap((list, i) =>
    list.map((m, j) => ({ source: `scenario${i}[${j}]`, text: m.text, otp: isOtp(m.text) })),
  ),
];

/** Every family of one-time code the server drops (packages/core/src/parsers/otp.ts). Synthetic. */
const ONE_TIME_CODES = [
  'Your login code: 000000',
  '000000 is your security code for SAMPLE BANK.',
  'Use authentication code 000000 to approve the payment.',
  'Your sign-in code is 000000',
  'Confirmation code: 000000',
  'TAN 000000 for your transfer to SAMPLE TRADERS.',
  'Never share this code: 000000',
  'Your one time PIN is 000000',
  'One-time code 000000 for SAMPLE BANK',
  'Your passcode is 000000',
  'O.T.P 000000 for login',
  'OTP000000 is valid for 5 minutes',
  'Verification code 000000',
] as const;

describe('the Shortcut OTP pattern (what the iPhone drops before sending)', () => {
  const pattern = shortcutOtpRegExp();
  const otps = SAMPLES.filter((s) => s.otp);
  const alerts = SAMPLES.filter((s) => !s.otp);

  it('is written for the Shortcuts "Match Text" action (ICU, inline case-insensitive flag)', () => {
    expect(SHORTCUT_OTP_PATTERN.startsWith('(?i)')).toBe(true);
  });

  it('has a real corpus to check against', () => {
    expect(otps.length).toBeGreaterThanOrEqual(2);
    expect(alerts.length).toBeGreaterThan(20);
  });

  it('matches every OTP fixture', () => {
    expect(otps.filter((s) => !pattern.test(s.text)).map((s) => s.source)).toStrictEqual([]);
  });

  it('matches every kind of one-time code the server drops, even those that never say OTP', () => {
    expect(ONE_TIME_CODES.filter((text) => !isOtp(text))).toStrictEqual([]);
    expect(ONE_TIME_CODES.filter((text) => !pattern.test(text))).toStrictEqual([]);
  });

  it('matches none of the money alerts, including Sampath’s “Do not Share OTP” footer', () => {
    expect(alerts.filter((s) => pattern.test(s.text)).map((s) => s.source)).toStrictEqual([]);
  });
});
