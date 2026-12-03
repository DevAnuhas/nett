import { assert, integer, property, stringMatching } from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { TransactionListItem } from '@nett/server/contracts.ts';
import { isBankReference, rowTitle } from './row-title';

type Row = Pick<TransactionListItem, 'merchant' | 'description' | 'kind' | 'counterpartLabel'>;

const PLACES = ['ComBank Savings', 'Sampath Savings', 'Cash'];

function row(description: string, rest: Partial<Row> = {}): Row {
  return { merchant: null, description, kind: 'purchase', counterpartLabel: 'Uncategorised', ...rest };
}

describe('isBankReference', () => {
  it('counts a reference number on its own or with the codes banks print around it', () => {
    for (const text of [
      '100000000001',
      '8000000001',
      '99999999',
      '100000000001:Int.Pd:03-11-2026 to 02-12-2026',
      '100000000001:INT.PD:03-11-2026 TO 02-12-2026',
      'IB CEFT CHGS 100000000001',
      'IB CEFT CHG 8000000001',
      'SET_QUA_CHRG_202611_1',
      '  100000000001  ',
    ]) {
      expect({ text, ref: isBankReference(text) }).toStrictEqual({ text, ref: true });
    }
  });

  it('never counts words, even beside a reference number', () => {
    for (const text of [
      'SAMPLE PHARMACY',
      'DIGITAL BANKING DIVISION',
      'IB CEFT CHGS SAMPLE LANDLORD',
      'SAMPLE CAFE 40000001',
      'eCom PAYPAL 12345678',
      'ATM CHGS 12345678',
      'K PERERA',
      'CREDIT TO A/C ••4417',
      'INTEREST',
      'Fee:Service Charge01-10-2026 TO 31-10-2026',
      'Fee: SMS_Alerts_202611_0700000000',
      'Cash, untracked',
    ]) {
      expect({ text, ref: isBankReference(text) }).toStrictEqual({ text, ref: false });
    }
  });

  it('needs a reference number: dates, short numbers and codes alone are not one', () => {
    for (const text of [
      '03-11-2026 to 02-12-2026',
      '12345',
      'IB CEFT CHGS',
      'A1B2C3D4E5',
      '',
      '   ',
      ':::',
    ]) {
      expect({ text, ref: isBankReference(text) }).toStrictEqual({ text, ref: false });
    }
  });

  it('never counts a description with a word of four or more letters outside the codes', () => {
    const word = stringMatching(/^[A-Za-z]{4,12}$/u).filter(
      (w) => !['CEFT', 'CHGS', 'CHRG'].includes(w.toUpperCase()),
    );
    assert(
      property(word, integer({ min: 100_000, max: 999_999_999_999 }), (w, n) => {
        expect(isBankReference(`${w} ${n}`)).toBe(false);
        expect(isBankReference(`${n}:${w}`)).toBe(false);
      }),
    );
  });
});

describe('rowTitle', () => {
  it('names interest by its kind or its category', () => {
    const interest = '100000000001:Int.Pd:03-11-2026 to 02-12-2026';
    expect(rowTitle(row(interest, { kind: 'interest', counterpartLabel: 'Interest' }), PLACES)).toBe(
      'Interest',
    );
    expect(rowTitle(row(interest, { kind: 'income', counterpartLabel: 'Interest' }), PLACES)).toBe(
      'Interest',
    );
  });

  it('names a bank fee by its kind or its category', () => {
    expect(
      rowTitle(row('IB CEFT CHGS 100000000001', { kind: 'fee', counterpartLabel: 'Bank fees' }), PLACES),
    ).toBe('Bank fee');
    expect(rowTitle(row('100000000001', { kind: 'purchase', counterpartLabel: 'Bank fees' }), PLACES)).toBe(
      'Bank fee',
    );
  });

  it("names a transfer between the owner's own places, in its direction", () => {
    expect(
      rowTitle(row('100000000001', { kind: 'transfer', counterpartLabel: 'To Sampath Savings' }), PLACES),
    ).toBe('Transfer to Sampath Savings');
    expect(
      rowTitle(row('8000000001', { kind: 'transfer', counterpartLabel: 'From ComBank Savings' }), PLACES),
    ).toBe('Transfer from ComBank Savings');
  });

  it('keeps the raw text when the other side is not one of the owner’s places, or the places are unknown', () => {
    expect(
      rowTitle(row('100000000001', { kind: 'transfer', counterpartLabel: 'To Sample Landlord' }), PLACES),
    ).toBe('100000000001');
    expect(rowTitle(row('100000000001', { kind: 'settlement', counterpartLabel: 'To Cash' }), PLACES)).toBe(
      '100000000001',
    );
    expect(
      rowTitle(row('100000000001', { kind: 'transfer', counterpartLabel: 'To Sampath Savings' }), null),
    ).toBe('100000000001');
  });

  it('keeps the raw text when nett knows nothing that names the row', () => {
    expect(
      rowTitle(row('100000000001', { kind: 'transfer', counterpartLabel: 'Unidentified' }), PLACES),
    ).toBe('100000000001');
    expect(rowTitle(row('99999999', { counterpartLabel: 'Groceries' }), PLACES)).toBe('99999999');
  });

  it('never retitles words, whatever the facts', () => {
    expect(
      rowTitle(row('IB CEFT CHGS SAMPLE LANDLORD', { kind: 'fee', counterpartLabel: 'Bank fees' }), PLACES),
    ).toBe('IB CEFT CHGS SAMPLE LANDLORD');
    expect(rowTitle(row('INTEREST', { kind: 'interest', counterpartLabel: 'Interest' }), PLACES)).toBe(
      'INTEREST',
    );
    expect(
      rowTitle(
        row('Savings for November', { kind: 'transfer', counterpartLabel: 'To Sampath Savings' }),
        PLACES,
      ),
    ).toBe('Savings for November');
  });

  it('titles by the merchant when there is one', () => {
    expect(
      rowTitle(row('PURCHASE   SAMPLE BAKERY', { merchant: 'SAMPLE BAKERY', kind: 'fee' }), PLACES),
    ).toBe('SAMPLE BAKERY');
  });
});
