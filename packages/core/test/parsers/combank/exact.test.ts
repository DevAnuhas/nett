/**
 * ComBank's parser reads the whole alert or nothing (D-140): every number in its place, and only
 * ComBank's own trailing text after it; an alert it reads is stamped in Sri Lanka time, where the
 * bank stamps it, whatever the person's own zone. Synthetic texts only; codes are 000000.
 */
import { describe, expect, it } from 'vitest';
import { parseComBankSms } from '../../../src/parsers/banks/combank/sms.ts';
import { COMBANK_SAMPLES } from '../../../src/parsers/banks/combank/fixtures/sms.ts';
import type { SmsInput } from '../../../src/types.ts';

function sms(text: string, overrides: Partial<SmsInput> = {}): SmsInput {
  return {
    text,
    sender: 'COMBANK',
    receivedAt: '2026-11-17T14:36:02+05:30',
    timeZone: 'Asia/Colombo',
    ...overrides,
  };
}

describe('combank sms: an alert read whole is stamped in Sri Lanka time', () => {
  it('reads a purchase’s stamp as Sri Lanka time for a profile in New York', () => {
    const input = sms(COMBANK_SAMPLES.purchaseLkr, { timeZone: 'America/New_York' });
    expect(parseComBankSms(input)).toMatchObject({ occurredAt: '2026-11-17T14:34:00+05:30' });
  });

  it('takes a credit’s day from when it arrived in Sri Lanka, for a profile in New York', () => {
    // 21:00 on 20/11 in Colombo is 10:30 that morning in New York: the credit at 20:57 is that day's.
    const input = sms(COMBANK_SAMPLES.credit, {
      timeZone: 'America/New_York',
      receivedAt: '2026-11-20T15:30:00Z',
    });
    expect(parseComBankSms(input)).toMatchObject({ occurredAt: '2026-11-20T20:57:00+05:30' });
  });
});
