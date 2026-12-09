/**
 * A statement file as a table of cells, whatever its container (docs/learned-formats.md §7): CSV
 * (comma, semicolon or tab), XLSX/ODS through SheetJS after checkZip, and PDF text (pdf.ts builds
 * the same shape). Learned templates read this shape only. Pure, never throws.
 */
import { parseCsv } from '../parsers/shared/csv.ts';
import type { CsvDelimiter } from '../parsers/shared/csv.ts';
import { cellText, loadBook } from '../parsers/shared/sheet.ts';
import type { Cell } from '../parsers/shared/sheet.ts';
import { MAX_STATEMENT_BYTES } from '../parsers/shared/statement.ts';
import { collapseSpaces, decodeText } from '../parsers/shared/text.ts';

export type { Cell } from '../parsers/shared/sheet.ts';

export type TableContainer = 'csv' | 'xlsx' | 'pdf_text';

/** What the PDF reader found besides the cells (pdf-table.ts), by row of the one sheet. */
/** Why a PDF can't be read (§7.1–§7.3), each with its own words for the person (server formats/upload.ts). */
export const PDF_FAILURES = [
  'locked',
  'wrong_password',
  'too_many_pages',
  'picture',
  'unreadable',
  'scan',
  'mixed',
  'hidden_text',
  'no_text',
  'blank_page',
] as const;

export type PdfFailure = (typeof PDF_FAILURES)[number];

export interface PdfFacts {
  /** Where each page's rows start. */
  pageStarts: number[];
  /** The table heading's first appearance, or null. */
  headingRow: number | null;
  /** Rows with an item across a column's edge: held inside the table. */
  unclearRows: number[];
  /** Rows printed at the bottom of two or more pages with amounts and no date: page totals to check. */
  pageTotalRows: number[];
  /** Lines and blank pages left out, each after a row; `couldHidePayment` when it held a number other than a page number. */
  dropped: { page: number; afterRow: number; couldHidePayment: boolean }[];
}

export interface StatementTable {
  container: TableContainer;
  /** The CSV field separator; null for other containers. */
  delimiter: CsvDelimiter | null;
  /** XLSX serial dates count from 1904 (old Mac workbooks). */
  date1904: boolean;
  /** Every sheet (a CSV or PDF is one) as rows of cells. */
  sheets: Cell[][][];
  /** The version of what made a PDF's cells (`pdf-1`); null for CSV and spreadsheets. */
  reader: string | null;
  /** A PDF's facts; null for CSV and spreadsheets. */
  pdf: PdfFacts | null;
}

export type TableResult =
  | { ok: true; table: StatementTable }
  | { ok: false; error: 'empty' | 'too_large' | 'unsupported' | 'unreadable'; detail: string }
  | { ok: false; error: 'pdf'; failure: PdfFailure; detail: string };

const DELIMITERS: readonly CsvDelimiter[] = [',', ';', '\t'];
const DELIMITER_SAMPLE_LINES = 40;
const MIN_FIELDS = 3;

/** '%PDF-' at the start. */
export function isPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 37 &&
    bytes[1] === 80 &&
    bytes[2] === 68 &&
    bytes[3] === 70 &&
    bytes[4] === 45
  );
}

/**
 * The separator of a CSV text: for each candidate, the most common field count (3 or more) over
 * the first non-blank lines, and how many lines have it. The candidate with the most such lines
 * wins; a tie keeps the earlier of comma, semicolon, tab. Comma when nothing has 3 fields.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  let best: { delimiter: CsvDelimiter; lines: number } = { delimiter: ',', lines: 0 };
  for (const delimiter of DELIMITERS) {
    const counts = new Map<number, number>();
    const records = parseCsv(text, delimiter)
      .filter((r) => r.some((c) => c.trim() !== ''))
      .slice(0, DELIMITER_SAMPLE_LINES);
    for (const record of records) {
      if (record.length >= MIN_FIELDS) counts.set(record.length, (counts.get(record.length) ?? 0) + 1);
    }
    const lines = Math.max(0, ...counts.values());
    if (lines > best.lines) best = { delimiter, lines };
  }
  return best.delimiter;
}

/** True when every cell of the row is empty. */
export function isBlankRow(row: readonly Cell[]): boolean {
  return row.every((c) => cellText(c) === '');
}

/** A label as templates compare it: single-spaced, lower-case, without a trailing colon. */
export function normLabel(text: string): string {
  return collapseSpaces(text)
    .toLowerCase()
    .replace(/[\s:：-]+$/u, '');
}

/** A row's labels as templates store a header: each cell normalised, trailing empty cells dropped. */
export function rowLabels(row: readonly Cell[]): string[] {
  const labels = row.map((c) => normLabel(cellText(c)));
  while (labels.length > 0 && labels.at(-1) === '') labels.pop();
  return labels;
}

/**
 * CSV and XLSX/ODS bytes as a table. PDF needs the asynchronous reader (pdf.ts); legacy .xls is
 * refused as the plug-ins refuse it.
 */
export function readSpreadsheetTable(bytes: Uint8Array): TableResult {
  if (bytes.length === 0) return { ok: false, error: 'empty', detail: 'the file is empty' };
  if (bytes.length > MAX_STATEMENT_BYTES) return { ok: false, error: 'too_large', detail: `${bytes.length}` };
  if (isPdf(bytes)) return { ok: false, error: 'unsupported', detail: 'a PDF is read by pdf.ts' };
  try {
    const delimiter = detectDelimiter(decodeText(bytes.subarray(0, 64 * 1024)));
    const book = loadBook(bytes, { delimiter });
    if ('ok' in book) {
      if (book.ok) return { ok: false, error: 'unreadable', detail: 'a statement instead of a workbook' };
      const error = book.error === 'unsupported_format' ? 'unsupported' : 'unreadable';
      return { ok: false, error, detail: book.detail ?? book.error };
    }
    return {
      ok: true,
      table: {
        container: book.container,
        delimiter: book.container === 'csv' ? delimiter : null,
        date1904: book.date1904,
        // A hidden sheet is not what the person sees: never sampled, never matched.
        sheets: book.sheets.filter((_, i) => book.hidden[i] !== true),
        reader: null,
        pdf: null,
      },
    };
  } catch (error) {
    return { ok: false, error: 'unreadable', detail: error instanceof Error ? error.message : String(error) };
  }
}

/** A heading is looked for, and learned, only in the first this many rows: of a sheet, or of a PDF's page. */
export const HEADER_SEARCH_ROWS = 60;

/** True when a row of a sheet is inside its heading window: 60 rows of the sheet, or of the row's page in a PDF. */
export function inHeaderWindow(table: StatementTable, row: number): boolean {
  if (table.pdf === null) return row < HEADER_SEARCH_ROWS;
  const start = table.pdf.pageStarts.findLast((s) => s <= row) ?? 0;
  return row - start < HEADER_SEARCH_ROWS;
}

function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** The first row equal to the header within the heading window of any sheet. */
export function locateHeader(
  header: readonly string[],
  table: StatementTable,
): { sheet: number; row: number } | null {
  for (const [sheet, rows] of table.sheets.entries()) {
    const at = rows.findIndex((r, row) => inHeaderWindow(table, row) && sameLabels(rowLabels(r), header));
    if (at !== -1) return { sheet, row: at };
  }
  return null;
}
