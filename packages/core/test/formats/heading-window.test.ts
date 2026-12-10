/**
 * One heading, at one position, for learning and reading (docs/learned-formats.md §3.2): the
 * sample anchors where apply will find the heading again, the window is 60 rows per sheet, or per
 * page for a PDF, and a model answer naming another row is refused. Synthetic tables only.
 */
import { describe, expect, it } from 'vitest';
import { HEADER_SEARCH_ROWS, locateHeader } from '../../src/formats/apply.ts';
import { SAMPLE_BANK_LAYOUT } from '../../src/formats/fixtures/statements.ts';
import { PDF_READER } from '../../src/formats/pdf-table.ts';
import { statementSample } from '../../src/formats/sample.ts';
import { resolveStatementTemplate } from '../../src/formats/statement-template.ts';
import { rowLabels } from '../../src/formats/table.ts';
import type { StatementTable } from '../../src/formats/table.ts';

const HEADER = ['Date', 'Value Date', 'Narration', 'Debit', 'Credit', 'Balance'];

function payment(day: number): string[] {
  const dd = String(day).padStart(2, '0');
  return [`${dd}/11/2026`, `${dd}/11/2026`, 'SAMPLE SHOP', '1,000.00', '', `${50 - day},000.00`];
}

function csvTable(rows: string[][]): StatementTable {
  return { container: 'csv', delimiter: ',', date1904: false, reader: null, sheets: [rows], pdf: null };
}

function pdfTable(rows: string[][], pdf: Partial<NonNullable<StatementTable['pdf']>>): StatementTable {
  return {
    container: 'pdf_text',
    delimiter: null,
    date1904: false,
    reader: PDF_READER,
    sheets: [rows],
    pdf: { pageStarts: [0], headingRow: null, unclearRows: [], pageTotalRows: [], dropped: [], ...pdf },
  };
}

function sampleOf(table: StatementTable): NonNullable<ReturnType<typeof statementSample>> {
  const sample = statementSample(table);
  if (sample === null) throw new Error('no sample');
  return sample;
}

const junk = (n: number) =>
  Array.from({ length: n }, (_, i) => [`Note ${String.fromCodePoint(65 + (i % 26))}`]);

describe('the heading window', () => {
  it('learns no heading past the 60th row of a spreadsheet, so nothing learnable is unmatchable', () => {
    const table = csvTable([...junk(HEADER_SEARCH_ROWS), HEADER, payment(1), payment(2)]);
    expect(locateHeader(rowLabels(HEADER), table)).toBeNull();
    expect(statementSample(table)?.rowIndex).not.toContain(HEADER_SEARCH_ROWS);
  });

  it('counts 60 rows from each page of a PDF, so a full cover page can’t push the heading out', () => {
    const rows = [...junk(55), HEADER, payment(1), payment(2)];
    const table = pdfTable(rows, { pageStarts: [0, 50], headingRow: 55 });
    expect(locateHeader(rowLabels(HEADER), table)).toStrictEqual({ sheet: 0, row: 55 });
  });

  it('anchors a PDF’s sample on the reader’s table heading, not page 2’s longer repeat', () => {
    const rows = [HEADER, payment(1), HEADER, ...[2, 3, 4, 5, 6].map((d) => payment(d))];
    const table = pdfTable(rows, { pageStarts: [0, 2], headingRow: 0 });
    expect(statementSample(table)?.headingRow).toBe(0);
  });

  it('refuses a model answer that names a different row from the one apply would find', () => {
    const rows = [HEADER, payment(1), HEADER, ...[2, 3, 4, 5, 6].map((d) => payment(d))];
    const table = pdfTable(rows, { pageStarts: [0, 2], headingRow: 0 });
    const sample = sampleOf(table);
    const secondHeading = sample.rowIndex.indexOf(2);
    const answer = {
      ...SAMPLE_BANK_LAYOUT,
      header_row: secondHeading,
      labels: {
        ...SAMPLE_BANK_LAYOUT.labels,
        opening: null,
        closing: null,
        account_number: null,
        currency: null,
        period: null,
        total_out: null,
      },
      end_markers: [],
    };
    expect(resolveStatementTemplate(answer, sample, table)).toMatchObject({
      ok: false,
      failure: 'invalid_template',
    });
  });

  it('anchors the sample where apply finds the heading, for any count of rows above it', () => {
    for (let above = 0; above < HEADER_SEARCH_ROWS; above += 7) {
      const table = csvTable([
        ...junk(above),
        HEADER,
        payment(1),
        payment(2),
        HEADER,
        payment(3),
        payment(4),
        payment(5),
      ]);
      const sample = statementSample(table);
      const at = locateHeader(rowLabels(HEADER), table);
      expect({ above, sheet: sample?.sheet, row: sample?.headingRow }).toStrictEqual({
        above,
        sheet: at?.sheet,
        row: at?.row,
      });
    }
  });
});
