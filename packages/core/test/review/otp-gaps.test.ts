/**
 * Review probe (security/money review): isOtp must "err on the side of dropping" (otp.ts), and an
 * OTP must never be stored. The server stores the body of EVERY non-OTP SMS a device sends (the
 * sender allow-list is applied after the insert, ingest.ts), so a one-time code the detector misses
 * lands in nett.originals.body. All texts below are synthetic; the codes are 000000-style.
 */
import { describe, expect, it } from 'vitest';
import { isOtp } from '../../src/parsers/otp.ts';

describe('review: one-time codes the detector misses', () => {
  const missed = [
    'Your authentication code is 000000. It expires in 5 minutes.',
    '000000 is your security code for the online purchase of USD 3.50 at EXAMPLEHOST.COM.',
    'Use 000000 to authorise your transaction of LKR 1,250.00. Never share this code.',
    'Your login code: 000000',
    'TAN 000000 for your fund transfer of LKR 15,000.00 to 1000****0001.',
    'Your one time PIN is 000000',
  ];

  it.each(missed)('drops: %s', (text) => {
    expect(isOtp(text)).toBe(true);
  });
});
