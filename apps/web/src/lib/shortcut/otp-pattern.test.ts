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

  it('matches none of the money alerts, including Sampath’s “Do not Share OTP” footer', () => {
    expect(alerts.filter((s) => pattern.test(s.text)).map((s) => s.source)).toStrictEqual([]);
  });
});
