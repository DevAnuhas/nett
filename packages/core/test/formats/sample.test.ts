/**
 * Reading a file as a table, and the minimised sample the model learns from (docs/learned-formats.md
 * §2.1): no digit leaves Nett.
 */
import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import {
  bytesOf,
  CARD_TYPED_CSV,
  SAMPLE_BANK_CSV,
  SIGNED_NEWEST_FIRST_CSV,
  sampleXlsx,
} from '../../src/formats/fixtures/statements.ts';
import {
  maskValues,
  SAMPLE_CELL_CHARS,
  SAMPLE_COLUMNS,
  SAMPLE_DATA_ROWS,
  SAMPLE_ROWS_ABOVE,
  statementSample,
} from '../../src/formats/sample.ts';
import type { StatementSample } from '../../src/formats/sample.ts';
import {
  detectDelimiter,
  isPdf,
  normLabel,
  readSpreadsheetTable,
  rowLabels,
} from '../../src/formats/table.ts';
import type { StatementTable } from '../../src/formats/table.ts';

function tableOf(bytes: Uint8Array): StatementTable {
  const read = readSpreadsheetTable(bytes);
  if (!read.ok) throw new Error(`${read.error}: ${read.detail}`);
  return read.table;
}

function sampleOf(bytes: Uint8Array): StatementSample {
  const sample = statementSample(tableOf(bytes));
  if (sample === null) throw new Error('no sample');
  return sample;
}

/** An XLSX whose first sheet is hidden and holds a decoy table. */
function hiddenFirstSheet(): Uint8Array {
  const decoy = utils.aoa_to_sheet([
    ['DECOY HEADING', 'Amount', 'Balance', 'Note'],
    ['01/11/2026', '1.00', '2.00', 'x'],
  ]);
  const real = utils.aoa_to_sheet([
    ['Date', 'Narration', 'Debit', 'Credit', 'Balance'],
    ['02/11/2026', 'SAMPLE SHOP', '1.00', '', '9.00'],
  ]);
  const book = utils.book_new();
  utils.book_append_sheet(book, decoy, 'Hidden');
  utils.book_append_sheet(book, real, 'Statement');
  book.Workbook = {
    Sheets: [
      { name: 'Hidden', Hidden: 1 },
      { name: 'Statement', Hidden: 0 },
    ],
  };
  const written: unknown = write(book, { type: 'array', bookType: 'xlsx' });
  if (!(written instanceof ArrayBuffer)) throw new TypeError('SheetJS did not write an ArrayBuffer');
  return new Uint8Array(written);
}

function dataCell(column: number): string {
  return column === 0 ? '01/11/2026' : `${'y'.repeat(70)} 1`;
}

/** 15 lines above a 15-column header, then 20 rows of over-long cells. */
function oversizedFile(): Uint8Array {
  const preamble = Array.from({ length: 15 }, (_, i) => `Line ${'x'.repeat(i)}`);
  const header = Array.from({ length: 15 }, (_, i) => `Col${'a'.repeat(i)}`).join(',');
  const data = Array.from({ length: 20 }, () => Array.from({ length: 15 }, (_, i) => dataCell(i)).join(','));
  return bytesOf([...preamble, header, ...data].join('\n'));
}

describe('readSpreadsheetTable', () => {
  it('reads CSV with commas, semicolons and tabs', () => {
    expect(tableOf(bytesOf(SAMPLE_BANK_CSV)).delimiter).toBe(',');
    expect(tableOf(bytesOf(SIGNED_NEWEST_FIRST_CSV)).delimiter).toBe(';');
    const tabbed = tableOf(bytesOf('Date\tDetails\tAmount\tBalance\n01/11/2026\tSAMPLE\t-1.00\t9.00\n'));
    expect(tabbed.delimiter).toBe('\t');
    expect(tabbed.sheets[0]?.[1]).toStrictEqual(['01/11/2026', 'SAMPLE', '-1.00', '9.00']);
  });

  it('reads XLSX through SheetJS, with numeric cells', () => {
    const table = tableOf(sampleXlsx());
    expect(table.container).toBe('xlsx');
    expect(table.delimiter).toBeNull();
    expect(table.sheets[0]?.[2]).toStrictEqual([
      'Tran Date',
      'Particulars',
      'Withdrawals',
      'Deposits',
      'Balance',
    ]);
    expect(table.sheets[0]?.[3]?.[0]).toBeTypeOf('number');
  });

  it('refuses empty files, PDFs (read elsewhere) and legacy .xls, and never throws', () => {
    expect(readSpreadsheetTable(new Uint8Array())).toMatchObject({ ok: false, error: 'empty' });
    expect(readSpreadsheetTable(bytesOf('%PDF-1.7\n'))).toMatchObject({ ok: false, error: 'unsupported' });
    const cfb = new Uint8Array([208, 207, 17, 224, 161, 177, 26, 225]);
    expect(readSpreadsheetTable(cfb)).toMatchObject({ ok: false, error: 'unsupported' });
    const brokenZip = new Uint8Array([80, 75, 3, 4, 0, 0, 0]);
    expect(readSpreadsheetTable(brokenZip)).toMatchObject({ ok: false, error: 'unreadable' });
  });

  it('detects a PDF by its signature, and keeps comma without three fields anywhere', () => {
    expect(isPdf(bytesOf('%PDF-1.4'))).toBe(true);
    expect(isPdf(bytesOf('PDF-1.4'))).toBe(false);
    expect(detectDelimiter('one line\nanother')).toBe(',');
  });
});

describe('labels', () => {
  it('normalises case, spaces and a trailing colon', () => {
    expect(normLabel('  Opening   Balance : ')).toBe('opening balance');
    expect(rowLabels(['Date', ' Narration ', null, ''])).toStrictEqual(['date', 'narration']);
  });
});

describe('maskValues', () => {
  it('masks numbers in every script, fractions and circled numbers included', () => {
    expect(maskValues('²①௰½')).toBe('####');
  });

  it('masks month and weekday names, so a date sends no value at all', () => {
    expect(maskValues('03-Nov-2026')).toBe('##-@@@-####');
    expect(maskValues('Monday 3 November')).toBe('@@@@@@ # @@@@@@@@');
    expect(maskValues('Sept 30, Thurs')).toBe('@@@@ ##, @@@@@');
    expect(maskValues('SAMPLE SUNSHINE STORES')).toBe('SAMPLE SUNSHINE STORES');
  });

  it('replaces every digit, any script, keeping the shape', () => {
    expect(maskValues('03/12/2026')).toBe('##/##/####');
    expect(maskValues('-1,250.00 DR')).toBe('-#,###.## DR');
    expect(maskValues('A/C ****4321')).toBe('A/C ****####');
    expect(maskValues('１２٣')).toBe('###');
  });
});

describe('statementSample', () => {
  it('sends the rows above the table, the header and the first rows, with no digit', () => {
    const { rows } = sampleOf(bytesOf(SAMPLE_BANK_CSV));
    expect(rows[6]?.slice(0, 6)).toStrictEqual([
      'Date',
      'Value Date',
      'Narration',
      'Debit',
      'Credit',
      'Balance',
    ]);
    expect(rows[7]?.slice(0, 6)).toStrictEqual([
      '##/##/####',
      '##/##/####',
      'SAMPLE GROCER COLOMBO',
      '#,###.##',
      '',
      '##,###.##',
    ]);
    expect(rows.flat().join(' ')).not.toMatch(/\d/u);
  });

  it('finds the transactions header, not a summary label row above it', () => {
    const combankLike = [
      'Account Number,Currency,Opening Balance,Deposits,Withdrawals,Closing Balance',
      '"8000000001","LKR","12,000.00","80,000.00","50,000.00","42,000.00"',
      '',
      'Transaction Date,Effective Date,Description,Payments,Receipts,Balance',
      '03 Aug 2026,03 Aug 2026,SAMPLE FOOD APP,"1,000.00",0.00,"11,000.00"',
      '04 Aug 2026,04 Aug 2026,SAMPLE SHOP,"1,000.00",0.00,"10,000.00"',
    ].join('\n');
    const sample = sampleOf(bytesOf(combankLike));
    expect(sample.rows[2]?.[0]).toBe('Transaction Date');
    expect(sample.rowIndex[2]).toBe(3);
  });

  it('sends at most as many rows without a heading as with one (19)', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `note ${'z'.repeat(i)},1`).join('\n');
    expect(sampleOf(bytesOf(lines)).rows).toHaveLength(SAMPLE_ROWS_ABOVE + 1 + SAMPLE_DATA_ROWS);
  });

  it('never samples or matches a hidden sheet', () => {
    const table = tableOf(hiddenFirstSheet());
    expect(table.sheets).toHaveLength(1);
    expect(sampleOf(hiddenFirstSheet()).rows.flat()).not.toContain('DECOY HEADING');
  });

  it('caps rows above, rows after, columns and cell length', () => {
    const { rows } = sampleOf(oversizedFile());
    expect(rows).toHaveLength(SAMPLE_ROWS_ABOVE + 1 + SAMPLE_DATA_ROWS);
    expect(Math.max(...rows.map((r) => r.length))).toBe(SAMPLE_COLUMNS);
    expect(Math.max(...rows.flat().map((c) => c.length))).toBe(SAMPLE_CELL_CHARS);
  });

  it('falls back to the first rows when nothing looks like a header, and is null for an empty table', () => {
    expect(sampleOf(bytesOf('just,one\n1,2\n')).rows).toStrictEqual([
      ['just', 'one'],
      ['#', '#'],
    ]);
    expect(
      statementSample({ container: 'csv', delimiter: ',', date1904: false, sheets: [[['']]] }),
    ).toBeNull();
  });

  it('samples XLSX numbers and serial dates masked', () => {
    const sample = sampleOf(sampleXlsx());
    expect(sample.container).toBe('xlsx');
    expect(sample.rows[3]).toStrictEqual(['#####', 'BALANCE B/F', '', '', '####']);
    expect(sample.rows[1]).toStrictEqual(['Account No', '##########', '', '', '']);
  });

  it('keeps a card statement’s Dr/Cr words and masks its card number', () => {
    const sample = sampleOf(bytesOf(CARD_TYPED_CSV));
    expect(sample.rows[4]?.[3]).toBe('Dr');
    expect(sample.rows[1]?.[1]).toBe('XXXX XXXX XXXX ####');
  });
});
