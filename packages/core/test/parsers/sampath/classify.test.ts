import { describe, expect, it } from 'vitest';
import { assert, integer, property, string } from 'fast-check';
import { classifySampathRow } from '../../../src/parsers/banks/sampath/classify.ts';
import type { RowClass, StatementRow } from '../../../src/types.ts';

function row(description: string, amount = -5000): StatementRow {
  return { seq: 0, txnDate: '2026-11-02', valueDate: null, description, amount, balance: null };
}

describe('sampath classifyRow: every family in docs/bank-formats.md', () => {
  it.each<[string, number, RowClass]>([
    [
      'Fee:Service Charge01-10-2026 TO 31-10-2026',
      -5000,
      { kind: 'fee', label: 'Fee:Service Charge01-10-2026 TO 31-10-2026' },
    ],
    ['Fee: SMS_Alerts_202610_0770000000', -4000, { kind: 'fee', label: 'Fee: SMS_Alerts_202610_0770000000' }],
    ['SET_QUA_CHRG_202610_1', -10_000, { kind: 'fee', label: 'SET_QUA_CHRG_202610_1' }],
    [
      'FEE:VISHWA_ANNUAL_FEE_2026_100000000001',
      -50_000,
      { kind: 'fee', label: 'FEE:VISHWA_ANNUAL_FEE_2026_100000000001' },
    ],
    [
      '100000000001:Int.Pd:01-11-2026 to 30-11-2026',
      1240,
      { kind: 'interest', label: '100000000001:Int.Pd:01-11-2026 to 30-11-2026' },
    ],
    ['eCom/REV PAYPAL                12345678', 30_000, { kind: 'reversal', merchant: 'PAYPAL' }],
    ['eCom/REV SAMPLE STREAMING 99999999', 149_000, { kind: 'reversal', merchant: 'SAMPLE STREAMING' }],
    ['REV 1112 PP SAMPLESHOP', 30_000, { kind: 'reversal', merchant: 'SAMPLESHOP' }],
    [
      'eCom PAYPAL                    12345678',
      -30_000,
      { kind: 'card_purchase', merchant: 'PAYPAL', channel: 'ecom' },
    ],
    [
      'eCom PAYPAL *SAMPLESHOP 12345678',
      -30_000,
      { kind: 'wallet', wallet: 'PAYPAL', merchant: 'SAMPLESHOP' },
    ],
    [
      'eCom SAMPLE STREAMING 99999999',
      -149_000,
      { kind: 'card_purchase', merchant: 'SAMPLE STREAMING', channel: 'ecom' },
    ],
    [
      'POS SAMPLE CAFE                40000001',
      -50_000,
      { kind: 'card_purchase', merchant: 'SAMPLE CAFE', channel: 'pos' },
    ],
    [
      'POS SAMPLE STORE - NUGEGOD     40000003',
      -324_560,
      { kind: 'card_purchase', merchant: 'SAMPLE STORE', channel: 'pos' },
    ],
    [
      'ATM SAMPLEBANK MAHARAGAMA BR',
      -503_000,
      { kind: 'atm_withdrawal', location: 'SAMPLEBANK MAHARAGAMA BR' },
    ],
    [
      'ATM WDL SAMPLEBANK MAHARAGAMA BR',
      -503_000,
      { kind: 'atm_withdrawal', location: 'SAMPLEBANK MAHARAGAMA BR' },
    ],
    ['OWN TFR NOV', 5_000_000, { kind: 'transfer', counterparty: 'OWN TFR NOV' }],
    ['CEFT/KAMAL SILVA/LUNCH', 100_000, { kind: 'transfer', counterparty: 'KAMAL SILVA/LUNCH' }],
    ['Funds Transfer 8000000001', -5_000_000, { kind: 'transfer', counterparty: '8000000001' }],
    ['rent for november', -1_500_000, { kind: 'transfer', counterparty: 'RENT FOR NOVEMBER' }],
    ['CASH DEPOSIT MAHARAGAMA', 1_000_000, { kind: 'cash_deposit', location: 'MAHARAGAMA' }],
  ])('%s', (description, amount, expected) => {
    expect(classifySampathRow(row(description, amount))).toStrictEqual(expected);
  });

  it.each(['', '   ', '#?!', 'eCom', 'POS', 'eCom/REV'])('is unknown for %j', (description) => {
    expect(classifySampathRow(row(description))).toStrictEqual({ kind: 'unknown' });
  });

  it('never throws', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 120 }), integer({ min: -1e9, max: 1e9 }), (d, amount) => {
        expect(classifySampathRow(row(d, amount)).kind).toBeTypeOf('string');
      }),
    );
  });
});
