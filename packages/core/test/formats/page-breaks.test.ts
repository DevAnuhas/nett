/**
 * Lines at a statement's page breaks (docs/learned-formats.md §4): balances carried between pages,
 * page totals and summary lines inside the table pass only when they check, and a derived closing
 * is refused when anything was skipped or dropped after the last payment. For every container;
 * synthetic statements only.
 */
import { describe, expect, it } from 'vitest';
import { applyStatementTemplate } from '../../src/formats/apply.ts';
import { bytesOf, SAMPLE_BANK_LAYOUT } from '../../src/formats/fixtures/statements.ts';
import { PDF_READER } from '../../src/formats/pdf-table.ts';
import type { StatementTable } from '../../src/formats/table.ts';
import { failureOf, learn, learnTable, OPTS, passed } from './support/learn-kit.ts';

const HEAD = [
  'Lanka Sample Bank PLC',
  'Account Statement',
  'Account Number:,1000222333',
  'Currency:,LKR',
  'Statement Period:,01/11/2026 to 30/11/2026',
  'Opening Balance:,"25,000.00"',
  '',
  'Date,Value Date,Narration,Debit,Credit,Balance',
];
const GROCER = '02/11/2026,02/11/2026,SAMPLE GROCER COLOMBO,"1,250.00",,"23,750.00"';
const SALARY = '05/11/2026,05/11/2026,SALARY SAMPLE EMPLOYER,,"150,000.00","173,750.00"';
const TRANSFER = '06/11/2026,06/11/2026,TRANSFER TO K SAMPLE,"10,000.00",,"163,750.00"';
const CHARGE = '13/11/2026,13/11/2026,SERVICE CHARGE,50.00,,"163,700.00"';
const TOTAL = 'Total,,,"11,300.00","150,000.00",';
const CLOSING = 'Closing Balance:,"163,700.00"';

function csv(...lines: string[]): Uint8Array {
  return bytesOf([...HEAD, ...lines, ''].join('\n'));
}

/** The recorded answer for a file that prints neither a closing line nor a total. */
const NO_CLOSING = {
  ...SAMPLE_BANK_LAYOUT,
  labels: { ...SAMPLE_BANK_LAYOUT.labels, closing: null, total_out: null },
  end_markers: [],
};
/** And for one that prints a closing line but no total. */
const NO_TOTAL = {
  ...SAMPLE_BANK_LAYOUT,
  labels: { ...SAMPLE_BANK_LAYOUT.labels, total_out: null },
  end_markers: [],
};

function checkOf(lines: string[]): string | null {
  return learn(csv(...lines), SAMPLE_BANK_LAYOUT).failure?.check ?? null;
}

describe('a balance carried between pages', () => {
  it('is skipped when it is the running balance there', () => {
    const { statement } = passed(
      learn(
        csv(GROCER, SALARY, ',,Balance B/F,,,"173,750.00"', TRANSFER, CHARGE, TOTAL, CLOSING),
        SAMPLE_BANK_LAYOUT,
      ),
    );
    expect(statement.rows.map((r) => r.description)).toStrictEqual([
      'SAMPLE GROCER COLOMBO',
      'SALARY SAMPLE EMPLOYER',
      'TRANSFER TO K SAMPLE',
      'SERVICE CHARGE',
    ]);
  });

  it('holds the import when it is one cent off', () => {
    expect(checkOf([GROCER, SALARY, ',,Balance B/F,,,"173,750.01"', TRANSFER, CHARGE, TOTAL, CLOSING])).toBe(
      'unread_row',
    );
  });
});

describe('a page total', () => {
  it('is skipped when it starts with a total label and adds up the rows above it', () => {
    const lines = [GROCER, SALARY, 'Total,,,"1,250.00","150,000.00",', TRANSFER, CHARGE, TOTAL, CLOSING];
    expect(passed(learn(csv(...lines), SAMPLE_BANK_LAYOUT)).statement.rows).toHaveLength(4);
  });

  it('ends the table when it is one cent off, so the payments after it hold the import', () => {
    expect(
      checkOf([GROCER, SALARY, 'Total,,,"1,250.01","150,000.00",', TRANSFER, CHARGE, TOTAL, CLOSING]),
    ).toBe('unread_row');
  });

  it('over one row is skipped only when it prints the running balance', () => {
    expect(checkOf([GROCER, 'Total,,,"1,250.00",,', SALARY, TRANSFER, CHARGE, TOTAL, CLOSING])).toBe(
      'unread_row',
    );
    const lines = [GROCER, 'Total,,,"1,250.00",,"23,750.00"', SALARY, TRANSFER, CHARGE, TOTAL, CLOSING];
    expect(passed(learn(csv(...lines), SAMPLE_BANK_LAYOUT)).statement.rows).toHaveLength(4);
  });

  it('with no total label is held as today (its date column reads as no date), unless the PDF reader marked it', () => {
    const lines = [
      GROCER,
      SALARY,
      'Carried over,,,"1,250.00","150,000.00",',
      TRANSFER,
      CHARGE,
      TOTAL,
      CLOSING,
    ];
    expect(checkOf(lines)).toBe('bad_date');
    const table = pdfOf(lines, { pageTotalRows: [10] });
    expect(passed(learnTable(table, SAMPLE_BANK_LAYOUT)).statement.rows).toHaveLength(4);
  });
});

describe('a page total, each of its conditions', () => {
  it('is read as a payment when it has a date, even where the PDF reader marked the line', () => {
    const lines = [
      GROCER,
      '03/11/2026,03/11/2026,SAMPLE GROCER COLOMBO,"1,250.00",,"22,500.00"',
      '05/11/2026,05/11/2026,SALARY SAMPLE EMPLOYER,,"150,000.00","172,500.00"',
      '06/11/2026,06/11/2026,TRANSFER TO K SAMPLE,"10,000.00",,"162,500.00"',
      'Total,,,"12,500.00","150,000.00",',
      'Closing Balance:,"162,500.00"',
    ];
    // Row 9 (after the 8 heading lines and the first payment) is the second grocer payment.
    const table = pdfOf(lines, { pageTotalRows: [9] });
    expect(passed(learnTable(table, SAMPLE_BANK_LAYOUT)).statement.rows).toHaveLength(4);
  });

  it('is held when it carries no total label, no end marker and no reader mark, even with no date', () => {
    const lines = [GROCER, SALARY, ',,Subtotal,"1,250.00","150,000.00",', TRANSFER, CHARGE, TOTAL, CLOSING];
    // Held as today: a line with an amount and no date.
    expect(checkOf(lines)).toBe('bad_date');
  });

  it('counts the payments since the last page total, not since the first payment', () => {
    const lines = [
      GROCER,
      SALARY,
      'Total,,,"1,250.00","150,000.00",',
      TRANSFER,
      CHARGE,
      'Total,,,"10,050.00",0.00,',
      '20/11/2026,20/11/2026,SAMPLE CAFE GALLE,500.00,,"163,200.00"',
      'Closing Balance:,"163,200.00"',
    ];
    expect(passed(learn(csv(...lines), SAMPLE_BANK_LAYOUT)).statement.rows).toHaveLength(5);
  });
});

describe('summary lines inside the table', () => {
  it('skip an opening line after the first payment and a closing line before the last, at the running balance', () => {
    const lines = [
      GROCER,
      SALARY,
      'Opening Balance:,"173,750.00"',
      TRANSFER,
      'Closing Balance:,"163,750.00"',
      CHARGE,
      TOTAL,
      CLOSING,
    ];
    const { statement } = passed(learn(csv(...lines), SAMPLE_BANK_LAYOUT));
    expect(statement.opening).toBe(2_500_000);
    expect(statement.rows).toHaveLength(4);
  });

  it('check a closing line followed by another, not only the last of them', () => {
    const lines = [
      GROCER,
      SALARY,
      'Closing Balance:,"173,000.00"',
      'Closing Balance:,"173,750.00"',
      TRANSFER,
      CHARGE,
      TOTAL,
      CLOSING,
    ];
    expect(checkOf(lines)).toBe('unread_row');
  });

  it('hold the import when they are not the running balance', () => {
    expect(checkOf([GROCER, SALARY, 'Opening Balance:,"173,000.00"', TRANSFER, CHARGE, TOTAL, CLOSING])).toBe(
      'unread_row',
    );
  });
});

describe('the last line', () => {
  it('refuses a derived closing when a line was skipped after the last payment', () => {
    // No printed closing: the closing would come from the last row, which can't prove the skip.
    const lines = [GROCER, SALARY, TRANSFER, CHARGE, ',,Balance C/F,,,"163,700.00"'];
    expect(learn(csv(...lines), NO_CLOSING).failure?.check).toBe('unverifiable');
  });

  it('refuses a derived closing when the PDF reader dropped a line after the last payment', () => {
    const lines = [GROCER, SALARY, TRANSFER, CHARGE];
    const table = pdfOf(lines, { dropped: [{ page: 0, afterRow: 11, couldHidePayment: true }] });
    expect(learnTable(table, NO_CLOSING).failure?.check).toBe('unverifiable');
  });

  it('reads the same file when the closing is printed', () => {
    const lines = [GROCER, SALARY, TRANSFER, CHARGE, ',,Balance C/F,,,"163,700.00"', CLOSING];
    expect(passed(learn(csv(...lines), NO_TOTAL)).statement.closing).toBe(16_370_000);
  });
});

describe('tables read from a PDF', () => {
  it('hold a line the reader could not cut cleanly', () => {
    const table = pdfOf([GROCER, SALARY, TRANSFER, CHARGE, TOTAL, CLOSING], { unclearRows: [9] });
    expect(learnTable(table, SAMPLE_BANK_LAYOUT).failure).toMatchObject({ check: 'unread_row', line: 10 });
  });

  it('are read only by a template of the same reader', () => {
    const lines = [GROCER, SALARY, TRANSFER, CHARGE, TOTAL, CLOSING];
    const { template } = passed(learnTable(pdfOf(lines), SAMPLE_BANK_LAYOUT));
    expect(template.reader).toBe(PDF_READER);
    expect(failureOf(applyStatementTemplate(template, pdfOf(lines), OPTS))).toBeNull();
    const older = { ...pdfOf(lines), reader: 'pdf-0' };
    expect(applyStatementTemplate(template, older, OPTS)).toStrictEqual({ ok: false, reason: 'no_match' });
  });
});

/** The same statement as a PDF's one sheet, with what the reader found. */
function pdfOf(lines: string[], facts: Partial<NonNullable<StatementTable['pdf']>> = {}): StatementTable {
  const rows = [...HEAD, ...lines].map((line) =>
    line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/u).map((c) => c.replaceAll('"', '')),
  );
  return {
    container: 'pdf_text',
    delimiter: null,
    date1904: false,
    reader: PDF_READER,
    sheets: [rows],
    pdf: { pageStarts: [0], headingRow: 7, unclearRows: [], pageTotalRows: [], dropped: [], ...facts },
  };
}
