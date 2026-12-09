/** The generic classifier of learned banks: only words every bank uses file a row by themselves. */
import { describe, expect, it } from 'vitest';
import { classifyLearnedRow } from '../../src/formats/classify.ts';
import type { StatementRow } from '../../src/types.ts';

function row(description: string, amount: number): StatementRow {
  return { seq: 0, txnDate: '2026-11-02', valueDate: null, description, amount, balance: null };
}

describe('classifyLearnedRow', () => {
  it('reads wallets, ATM withdrawals, interest, tax and fees', () => {
    expect(classifyLearnedRow(row('PAYPAL *SAMPLESHOP', -1000))).toMatchObject({
      kind: 'wallet',
      wallet: 'PAYPAL',
    });
    expect(classifyLearnedRow(row('ATM WDL SAMPLE ROAD', -500_000))).toStrictEqual({
      kind: 'atm_withdrawal',
      location: 'ATM WDL SAMPLE ROAD',
    });
    expect(classifyLearnedRow(row('Interest Credit', 1200))).toStrictEqual({
      kind: 'interest',
      label: 'INTEREST CREDIT',
    });
    expect(classifyLearnedRow(row('WHT ON INTEREST', -60))).toMatchObject({ kind: 'tax', credit: false });
    expect(classifyLearnedRow(row('SERVICE CHARGE', -5000))).toStrictEqual({
      kind: 'fee',
      label: 'SERVICE CHARGE',
    });
  });

  it('reads a fee by its word anywhere in the description', () => {
    expect(classifyLearnedRow(row('SMS ALERT FEE', -100))).toMatchObject({ kind: 'fee' });
  });

  it('does not call a fee or an ATM what only looks like one', () => {
    expect(classifyLearnedRow(row('SAMPLE COFFEE HOUSE', -800))).toMatchObject({ kind: 'card_purchase' });
    expect(classifyLearnedRow(row('ATM DEPOSIT REVERSAL', 500))).toStrictEqual({ kind: 'unknown' });
    expect(classifyLearnedRow(row('FEE REFUND', 100))).toStrictEqual({ kind: 'unknown' });
    expect(classifyLearnedRow(row('INTEREST ON LOAN', -900))).toStrictEqual({ kind: 'unknown' });
  });

  it('leaves a bare reference as a transfer, and names and shops to rules and questions', () => {
    expect(classifyLearnedRow(row('100000000001', -1_000_000))).toStrictEqual({
      kind: 'transfer',
      counterparty: '100000000001',
    });
    expect(classifyLearnedRow(row('K SAMPLE', -1_000_000))).toMatchObject({
      kind: 'card_purchase',
      merchant: 'K SAMPLE',
    });
    expect(classifyLearnedRow(row('SALARY SAMPLE EMPLOYER', 15_000_000))).toStrictEqual({ kind: 'unknown' });
    expect(classifyLearnedRow(row('', -100))).toStrictEqual({ kind: 'unknown' });
  });
});
