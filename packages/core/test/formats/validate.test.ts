/** Every validation rule of docs/learned-formats.md §4, failing and passing. */
import { describe, expect, it } from 'vitest';
import type { ApplyFacts } from '../../src/formats/apply.ts';
import { FORMAT_CHECKS } from '../../src/formats/checks.ts';
import { validateLearnedStatement } from '../../src/formats/validate.ts';
import type { ParsedStatement, StatementRow } from '../../src/types.ts';

const TODAY = '2026-12-09';

function row(
  seq: number,
  txnDate: string,
  money: { amount: number; balance: number | null },
  description = `SAMPLE ${seq}`,
): StatementRow {
  return { seq, txnDate, valueDate: null, description, amount: money.amount, balance: money.balance };
}

/** A statement that passes every rule: opening 1,000.00, two rows, closing 1,300.00. */
function good(): { statement: ParsedStatement; facts: ApplyFacts } {
  const rows = [
    row(0, '2026-11-02', { amount: -20_000, balance: 80_000 }),
    row(1, '2026-11-05', { amount: 50_000, balance: 130_000 }),
  ];
  return {
    statement: {
      bankCode: 'samplebank',
      format: 'learned-csv-v1',
      account: { kind: 'account_number', value: '1000222333' },
      currency: 'LKR',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      opening: 100_000,
      closing: 130_000,
      openingDerived: false,
      closingDerived: false,
      rows,
    },
    facts: {
      amountRows: 2,
      summaryRows: 0,
      printed: {
        opening: 100_000,
        closing: 130_000,
        totalOut: 20_000,
        totalIn: 50_000,
        period: { start: '2026-11-01', end: '2026-11-30' },
      },
      lines: [5, 6],
    },
  };
}

function check(statement: ParsedStatement, facts: ApplyFacts) {
  return validateLearnedStatement(statement, facts, { today: TODAY });
}

describe('validateLearnedStatement', () => {
  it('passes a statement that keeps every rule', () => {
    const { statement, facts } = good();
    expect(check(statement, facts)).toBeNull();
  });

  it('no_rows: at least one payment', () => {
    const { statement, facts } = good();
    expect(check({ ...statement, rows: [] }, facts)?.check).toBe('no_rows');
  });

  it('unread_row: every row with an amount was read (the file’s own count)', () => {
    const { statement, facts } = good();
    expect(check(statement, { ...facts, amountRows: 3 })).toStrictEqual({
      check: 'unread_row',
      message: 'The file has 3 rows with amounts, and Nett read 2 of them.',
    });
    // A printed opening line with an amount counts as read.
    expect(check(statement, { ...facts, amountRows: 3, summaryRows: 1 })).toBeNull();
  });

  it('bad_date: nothing after today', () => {
    const { statement, facts } = good();
    const rows = [statement.rows[0]!, { ...statement.rows[1]!, txnDate: '2026-12-10' }];
    const printed = { ...facts.printed, period: null };
    expect(check({ ...statement, rows }, { ...facts, printed })).toMatchObject({
      check: 'bad_date',
      line: 6,
    });
  });

  it('date_order: dates run oldest first once read', () => {
    const { statement, facts } = good();
    const rows = [{ ...statement.rows[0]!, txnDate: '2026-11-09' }, statement.rows[1]!];
    expect(check({ ...statement, rows }, facts)).toMatchObject({ check: 'date_order', line: 6 });
  });

  it('outside_period: every row inside the printed period', () => {
    const { statement, facts } = good();
    const printed = { ...facts.printed, period: { start: '2026-11-03', end: '2026-11-30' } };
    expect(check(statement, { ...facts, printed })).toMatchObject({ check: 'outside_period', line: 5 });
  });

  it('unverifiable: without a running balance, money in equal to money out proves no sign', () => {
    const { statement, facts } = good();
    const rows = [
      row(0, '2026-11-02', { amount: -20_000, balance: null }),
      row(1, '2026-11-05', { amount: 20_000, balance: null }),
    ];
    const printed = { ...facts.printed, closing: 100_000, totalOut: 20_000, totalIn: 20_000 };
    expect(check({ ...statement, rows, closing: 100_000 }, { ...facts, printed })?.check).toBe(
      'unverifiable',
    );
  });

  it('unverifiable: a running balance, or a printed opening and closing, must prove the signs', () => {
    const { statement, facts } = good();
    const rows = statement.rows.map((r) => Object.assign(structuredClone(r), { balance: null }));
    const noEnds = { ...facts, printed: { ...facts.printed, opening: null } };
    expect(check({ ...statement, rows }, noEnds)?.check).toBe('unverifiable');
    // Printed opening and closing prove them without row balances.
    expect(check({ ...statement, rows }, facts)).toBeNull();
    // An opening derived from the only row proves nothing.
    const one = {
      ...statement,
      rows: [statement.rows[0]!],
      openingDerived: true,
      closing: 80_000,
    };
    const oneFacts = {
      ...facts,
      amountRows: 1,
      printed: { ...facts.printed, opening: null, closing: null, totalOut: null, totalIn: null },
    };
    expect(check(one, oneFacts)?.message).toBe(
      'This file has one payment and no opening balance, so Nett can’t check which way the money went.',
    );
  });

  it('balance_chain: each printed balance is the one before it plus the row', () => {
    const { statement, facts } = good();
    const rows = [statement.rows[0]!, { ...statement.rows[1]!, balance: 129_000 }];
    const failure = check({ ...statement, rows }, facts);
    expect(failure).toMatchObject({
      check: 'balance_chain',
      line: 6,
      selfCheck: { kind: 'row_balance', seq: 1, expected: 130_000, printed: 129_000, difference: -1000 },
    });
    expect(failure?.message).toBe(
      'Row 6 (2026-11-05, SAMPLE 1) doesn’t add up: the balance before it plus its amount is 1,300.00, and the file prints 1,290.00.',
    );
  });

  it('closing: opening plus every movement is the closing', () => {
    const { statement, facts } = good();
    const failure = check({ ...statement, closing: 131_000 }, facts);
    expect(failure).toMatchObject({
      check: 'closing',
      selfCheck: { kind: 'closing', expected: 130_000, printed: 131_000, difference: 1000 },
    });
    expect(failure?.message).toBe(
      'The rows add up to a closing balance of 1,300.00, and the file prints 1,310.00.',
    );
  });

  it('totals: money out and money in agree with the printed totals', () => {
    const { statement, facts } = good();
    expect(check(statement, { ...facts, printed: { ...facts.printed, totalOut: 21_000 } })).toStrictEqual({
      check: 'totals',
      message: 'Money out adds up to 200.00, and the file prints a total of 210.00.',
      expected: 20_000,
      printed: 21_000,
    });
    expect(check(statement, { ...facts, printed: { ...facts.printed, totalIn: 49_000 } })?.message).toBe(
      'Money in adds up to 500.00, and the file prints a total of 490.00.',
    );
  });

  it('imports a legitimate same-day repeat: out, back and out again, each its own row', () => {
    const { statement, facts } = good();
    const rows = [
      row(0, '2026-11-02', { amount: -20_000, balance: 80_000 }, 'TRANSFER TO SAMPLE SAVINGS'),
      row(1, '2026-11-02', { amount: 20_000, balance: 100_000 }, 'TRANSFER FROM SAMPLE SAVINGS'),
      row(2, '2026-11-02', { amount: -20_000, balance: 80_000 }, 'TRANSFER TO SAMPLE SAVINGS'),
      row(3, '2026-11-05', { amount: 50_000, balance: 130_000 }),
    ];
    const printed = { ...facts.printed, totalOut: 40_000, totalIn: 70_000 };
    expect(
      check({ ...statement, rows }, { ...facts, amountRows: 4, lines: [5, 6, 7, 8], printed }),
    ).toBeNull();
  });

  it('fails balance_chain on a true duplicate: the same row read twice breaks the running balance', () => {
    const { statement, facts } = good();
    const rows = [
      row(0, '2026-11-02', { amount: -20_000, balance: 80_000 }, 'TRANSFER TO SAMPLE SAVINGS'),
      row(1, '2026-11-02', { amount: -20_000, balance: 80_000 }, 'TRANSFER TO SAMPLE SAVINGS'),
      row(2, '2026-11-05', { amount: 50_000, balance: 130_000 }),
    ];
    const printed = { ...facts.printed, totalOut: 40_000, totalIn: 50_000 };
    expect(check({ ...statement, rows }, { ...facts, amountRows: 3, lines: [5, 6, 7], printed })?.check).toBe(
      'balance_chain',
    );
  });

  it('no_movement: a column of zeros is not a mapping', () => {
    const { statement, facts } = good();
    const rows = statement.rows.map((r) =>
      Object.assign(structuredClone(r), { amount: 0, balance: 100_000 }),
    );
    const printed = { ...facts.printed, closing: 100_000, totalOut: 0, totalIn: 0 };
    expect(check({ ...statement, rows, closing: 100_000 }, { ...facts, printed })?.check).toBe('no_movement');
  });

  it('names every rule in one list', () => {
    expect(FORMAT_CHECKS).toStrictEqual([
      'no_rows',
      'unread_row',
      'bad_date',
      'ambiguous_dates',
      'date_order',
      'outside_period',
      'unverifiable',
      'balance_chain',
      'closing',
      'totals',
      'no_movement',
      'currency',
      'orientation',
      'card_direction',
    ]);
  });
});
