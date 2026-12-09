/** The SMS fingerprint's source (ARCHITECTURE.md §5.1 step 2): one message, one source string. */
import { describe, expect, it } from 'vitest';
import { smsFingerprintSource } from '../../src/reconcile/fingerprint.ts';

const TEXT =
  'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.';
const AT = '2026-11-17T14:36:02+05:30';
const FIRST = '0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51';
const SECOND = '9a1c2e3d-4b5f-4a60-8b71-c2d3e4f5a6b7';

describe('smsFingerprintSource', () => {
  it('is one source for the same sender, text and second, whatever the offset or case', () => {
    expect(smsFingerprintSource(' combank ', TEXT, AT)).toBe(
      smsFingerprintSource('COMBANK', TEXT, '2026-11-17T09:06:02.400Z'),
    );
  });

  it('keeps a message without a delivery id exactly as it was fingerprinted before ids existed', () => {
    expect(smsFingerprintSource('COMBANK', TEXT, AT)).toBe(
      ['COMBANK', TEXT, '2026-11-17T09:06:02Z'].join('\u001F'),
    );
  });

  it('tells apart two identical texts in the same second that came with different delivery ids', () => {
    const first = smsFingerprintSource('COMBANK', TEXT, AT, FIRST);
    expect(first).not.toBe(smsFingerprintSource('COMBANK', TEXT, AT, SECOND));
    expect(first).not.toBe(smsFingerprintSource('COMBANK', TEXT, AT));
  });

  it('is one source for one delivery id, in either case', () => {
    expect(smsFingerprintSource('COMBANK', TEXT, AT, FIRST.toUpperCase())).toBe(
      smsFingerprintSource('COMBANK', TEXT, AT, FIRST),
    );
  });
});
