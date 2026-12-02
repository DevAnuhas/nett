import { describe, expect, it } from 'vitest';
import { assert, integer, property, string } from 'fast-check';
import { classifyComBankRow } from '../../../src/parsers/banks/combank/classify.ts';
import type { RowClass, StatementRow } from '../../../src/types.ts';

function row(description: string, amount = -100_000): StatementRow {
  return { seq: 0, txnDate: '2026-11-03', valueDate: '2026-11-02', description, amount, balance: null };
}

describe('combank classifyRow: every family in docs/bank-formats.md', () => {
  it.each<[string, number, RowClass]>([
    [
      'PURCHASE   SAMPLE FOOD APP',
      -100_000,
      { kind: 'card_purchase', merchant: 'SAMPLE FOOD APP', channel: 'card' },
    ],
    [
      'PURCHASE SAMPLE CAFE COLOMBO 05 LK',
      -85_000,
      { kind: 'card_purchase', merchant: 'SAMPLE CAFE', channel: 'card' },
    ],
    [
      'PURCHASE   EXAMPLEHOST.COM* AB12CD',
      -121_540,
      { kind: 'card_purchase', merchant: 'EXAMPLEHOST.COM', channel: 'card' },
    ],
    [
      'WITHDRAWAL OTHERBANK OLD ROAD R',
      -500_000,
      { kind: 'atm_withdrawal', location: 'OTHERBANK OLD ROAD R' },
    ],
    [
      'WITHDRAWAL CITY OFFICE-1 BR COLOMBO',
      -500_000,
      { kind: 'atm_withdrawal', location: 'CITY OFFICE-1 BR COLOMBO' },
    ],
    ['IB CEFT CHGS K PERERA', -2500, { kind: 'fee', label: 'IB CEFT CHGS', relatedPayee: 'K PERERA' }],
    [
      'IB CEFT CHGS 100000000001',
      -2500,
      { kind: 'fee', label: 'IB CEFT CHGS', relatedPayee: '100000000001' },
    ],
    ['ATM CHGS OTHERBANK OLD ROAD R', -3000, { kind: 'fee', label: 'ATM CHGS OTHERBANK OLD ROAD R' }],
    ['SMS ALERT CHARGES', -5000, { kind: 'fee', label: 'SMS ALERT CHARGES' }],
    ['INTEREST', 15_235, { kind: 'interest', label: 'INTEREST' }],
    ['DEBIT INTEREST ADJ', -1200, { kind: 'interest', label: 'DEBIT INTEREST ADJ' }],
    ['ADVANCE INCOME TAX', -762, { kind: 'tax', label: 'ADVANCE INCOME TAX', credit: false }],
    ['ADV.INCOME TX CREDIT', 762, { kind: 'tax', label: 'ADV.INCOME TX CREDIT', credit: true }],
    ['PUR REV SAMPLE ELECTRONICS', 1_250_000, { kind: 'reversal', merchant: 'SAMPLE ELECTRONICS' }],
    ['RETURN SAV SAMPLE FASHION', 780_000, { kind: 'reversal', merchant: 'SAMPLE FASHION' }],
    ['DEPOSIT-NUGEGODA CRM1 BR', 1_000_000, { kind: 'cash_deposit', location: 'NUGEGODA' }],
    ['DEPOSIT-CITY OFFICE CRM2 BR', 1_000_000, { kind: 'cash_deposit', location: 'CITY OFFICE' }],
    ['PAYPAL *SAMPLEGAMES', -299_000, { kind: 'wallet', wallet: 'PAYPAL', merchant: 'SAMPLEGAMES' }],
    [
      'PURCHASE   PAYPAL *SAMPLEGAMES',
      -299_000,
      { kind: 'wallet', wallet: 'PAYPAL', merchant: 'SAMPLEGAMES' },
    ],
    ['PP*1234SAMPLESHOP', -150_000, { kind: 'wallet', wallet: 'PAYPAL', merchant: 'SAMPLESHOP' }],
    ['K PERERA', -1_500_000, { kind: 'transfer', counterparty: 'K PERERA' }],
    ['KAMAL SILVA', 100_000, { kind: 'transfer', counterparty: 'KAMAL SILVA' }],
    ['ACME HOLDINGS PVT LTD', 25_000_000, { kind: 'transfer', counterparty: 'ACME HOLDINGS PVT LTD' }],
    ['100000000001', -5_000_000, { kind: 'transfer', counterparty: '100000000001' }],
    ['0123456789/NOV', -5_000_000, { kind: 'transfer', counterparty: '0123456789/NOV' }],
    ['IB CEFT K PERERA', -1_500_000, { kind: 'transfer', counterparty: 'K PERERA' }],
    ['CEFT-AMA PERERA', 200_000, { kind: 'transfer', counterparty: 'AMA PERERA' }],
    ['FD PLACEMENT 7000000123', -100_000_000, { kind: 'transfer', counterparty: 'FD PLACEMENT 7000000123' }],
    [
      'FIXED DEPOSIT 7000000123',
      -100_000_000,
      { kind: 'transfer', counterparty: 'FIXED DEPOSIT 7000000123' },
    ],
    ['SAMPLE AUTO TRADERS', 185_000_000, { kind: 'transfer', counterparty: 'SAMPLE AUTO TRADERS' }],
  ])('%s', (description, amount, expected) => {
    expect(classifyComBankRow(row(description, amount))).toStrictEqual(expected);
  });

  it('is case- and spacing-insensitive', () => {
    expect(classifyComBankRow(row('  purchase   sample   cafe  '))).toStrictEqual({
      kind: 'card_purchase',
      merchant: 'SAMPLE CAFE',
      channel: 'card',
    });
    expect(classifyComBankRow(row('ib  ceft  chgs  k perera'))).toStrictEqual({
      kind: 'fee',
      label: 'IB CEFT CHGS',
      relatedPayee: 'K PERERA',
    });
  });

  it('decides tax credit by the sign of the amount', () => {
    expect(classifyComBankRow(row('ADVANCE INCOME TAX', 500))).toStrictEqual({
      kind: 'tax',
      label: 'ADVANCE INCOME TAX',
      credit: true,
    });
    expect(classifyComBankRow(row('ADV.INCOME TX CREDIT', -500))).toStrictEqual({
      kind: 'tax',
      label: 'ADV.INCOME TX CREDIT',
      credit: false,
    });
  });

  it.each(['', '   ', '#?!', 'PURCHASE', 'WITHDRAWAL'])('is unknown for %j', (description) => {
    expect(classifyComBankRow(row(description))).toStrictEqual({ kind: 'unknown' });
  });

  it('never throws', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 120 }), integer({ min: -1e9, max: 1e9 }), (d, amount) => {
        expect(classifyComBankRow(row(d, amount)).kind).toBeTypeOf('string');
      }),
    );
  });
});
