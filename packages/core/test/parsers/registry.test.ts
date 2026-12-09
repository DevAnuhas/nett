import { describe, expect, it } from 'vitest';
import { assert, property, string, uint8Array } from 'fast-check';
import {
  PARSERS,
  detectStatementParser,
  getParser,
  knownSenders,
  parseSms,
  parserForSender,
} from '../../src/parsers/index.ts';
import { COMBANK_SAMPLES } from '../../src/parsers/banks/combank/fixtures/sms.ts';
import { writeComBankCsv } from '../../src/parsers/banks/combank/fixtures/statement.ts';
import { SAMPATH_SAMPLES } from '../../src/parsers/banks/sampath/fixtures/sms.ts';
import { writeSampathXlsx } from '../../src/parsers/banks/sampath/fixtures/statement.ts';

const COMBANK_CSV = writeComBankCsv({
  accountNumber: '8000000001',
  currency: 'LKR',
  opening: 100_000,
  rows: [{ txnDate: '2026-11-03', description: 'PURCHASE   SAMPLE CAFE', amount: -85_000 }],
}).bytes;

const SAMPATH_XLSX = writeSampathXlsx({
  accountNumber: '100000000001',
  holderName: 'A SAMPLE HOLDER',
  address: '1 SAMPLE ROAD',
  currency: 'LKR',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  generatedAt: { year: 2026, month: 12, day: 1, hour: 9, minute: 0, second: 0 },
  opening: 100_000,
  rows: [{ txnDate: '2026-11-02', description: 'Fee:Service Charge01-10-2026 TO 31-10-2026', amount: -5000 }],
}).bytes;

function input(text: string, sender: string): Parameters<typeof parseSms>[0] {
  return { text, sender, receivedAt: '2026-11-30T21:00:00+05:30', timeZone: 'Asia/Colombo' };
}

describe('parser registry', () => {
  it('registers ComBank and Sampath with unique codes and senders', () => {
    expect(PARSERS.map((p) => p.bankCode)).toStrictEqual(['combank', 'sampath']);
    expect(knownSenders()).toStrictEqual(['COMBANK', 'SAMPATHTXN']);
    expect(new Set(knownSenders().map((s) => s.toUpperCase())).size).toBe(knownSenders().length);
  });

  it('looks plug-ins up by code and by sender (trimmed, any case)', () => {
    expect(getParser('combank')!.displayName).toBe('Commercial Bank of Ceylon');
    expect(getParser('nope')).toBeNull();
    expect(parserForSender(' combank ')?.bankCode).toBe('combank');
    expect(parserForSender('SampathTxn')?.bankCode).toBe('sampath');
    expect(parserForSender('MUM')).toBeNull();
  });

  it('matches a plug-in bank’s sender however it is written, through normalizeSender (D-132)', () => {
    expect(parserForSender('Com-Bank')?.bankCode).toBe('combank');
    expect(parserForSender('SAMPATH TXN')?.bankCode).toBe('sampath');
    expect(parserForSender('+94 77 123 4567')).toBeNull();
    expect(parserForSender('')).toBeNull();
  });

  it('declares sane metadata', () => {
    for (const p of PARSERS) {
      expect(p.parserVersion).toMatch(/^\d+\.\d+\.\d+$/u);
      expect(p.postingWindowDays.before).toBeGreaterThanOrEqual(0);
      expect(p.postingWindowDays.after).toBeGreaterThanOrEqual(p.postingWindowDays.before);
    }
  });

  it('knows the ComBank and Sampath fee conventions', () => {
    expect(getParser('combank')!.feePatterns).toStrictEqual([]);
    const [pattern] = getParser('sampath')!.feePatterns;
    expect(pattern).toStrictEqual({
      kind: 'atm_folded',
      dispenseUnitMinor: 10_000,
      knownFeeRemaindersMinor: [3000],
    });
    expect(503_000 % pattern!.dispenseUnitMinor).toBe(3000);
  });
});

describe('parseSms routing', () => {
  it('routes by sender', () => {
    expect(parseSms(input(COMBANK_SAMPLES.purchaseLkr, 'COMBANK'))).toMatchObject({
      bankCode: 'combank',
      parsed: { type: 'card_purchase', merchant: 'SAMPLE CAFE' },
    });
    expect(parseSms(input(SAMPATH_SAMPLES.pos, 'SAMPATHTXN'))).toMatchObject({
      bankCode: 'sampath',
      parsed: { type: 'card_purchase', merchant: 'SAMPLE CAFE' },
    });
  });

  it('drops OTPs before routing, whatever the sender', () => {
    expect(parseSms(input(COMBANK_SAMPLES.otpLogin, 'COMBANK'))).toStrictEqual({
      bankCode: null,
      parsed: { type: 'otp' },
    });
    expect(parseSms(input(COMBANK_SAMPLES.otpMerchant, 'SOMEONE'))).toStrictEqual({
      bankCode: null,
      parsed: { type: 'otp' },
    });
  });

  it('does not treat the Sampath footer as an OTP', () => {
    expect(parseSms(input(SAMPATH_SAMPLES.atm, 'SAMPATHTXN')).parsed.type).toBe('atm_withdrawal');
  });

  it('leaves unknown senders unrecognised', () => {
    expect(parseSms(input(COMBANK_SAMPLES.purchaseLkr, 'MUM'))).toStrictEqual({
      bankCode: null,
      parsed: { type: 'unrecognised' },
    });
  });

  it('does not let one bank parse the other bank template', () => {
    expect(parseSms(input(SAMPATH_SAMPLES.pos, 'COMBANK')).parsed).toStrictEqual({ type: 'unrecognised' });
    expect(parseSms(input(COMBANK_SAMPLES.purchaseLkr, 'SAMPATHTXN')).parsed).toStrictEqual({
      type: 'unrecognised',
    });
  });

  it('never throws', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 300 }), string({ maxLength: 12 }), (text, sender) => {
        expect(parseSms(input(text, sender)).parsed.type).toBeTypeOf('string');
        expect(parseSms(input(text, 'COMBANK')).parsed.type).toBeTypeOf('string');
        expect(parseSms(input(text, 'SAMPATHTXN')).parsed.type).toBeTypeOf('string');
      }),
    );
  });
});

describe('detectStatementParser', () => {
  it('detects each format by content, not by extension', () => {
    expect(detectStatementParser('statement.csv', COMBANK_CSV)?.bankCode).toBe('combank');
    expect(detectStatementParser('statement.xlsx', COMBANK_CSV)?.bankCode).toBe('combank');
    expect(detectStatementParser('statement.xlsx', SAMPATH_XLSX)?.bankCode).toBe('sampath');
    expect(detectStatementParser('statement.csv', SAMPATH_XLSX)?.bankCode).toBe('sampath');
    expect(detectStatementParser('statement.pdf', new TextEncoder().encode('%PDF-1.7'))).toBeNull();
  });

  it('parses what it detects', () => {
    for (const bytes of [COMBANK_CSV, SAMPATH_XLSX]) {
      const parser = detectStatementParser('file', bytes);
      expect(parser?.parseStatement('file', bytes).ok).toBe(true);
    }
  });

  it('never throws on random bytes, and every plug-in stays total', () => {
    assert(
      property(uint8Array({ maxLength: 1500 }), (bytes) => {
        expect(() => detectStatementParser('x', bytes)).not.toThrow();
        for (const p of PARSERS) {
          expect(p.parseStatement('x', bytes).ok).toBeTypeOf('boolean');
          expect(p.sniffStatement('x', bytes)).toBeTypeOf('boolean');
        }
      }),
      { numRuns: 200 },
    );
  });
});
