/**
 * A statement file as a table, whatever its container (docs/learned-formats.md §7): spreadsheets
 * and CSV, and a PDF's text layer when the caller asks for it. A PDF is opened only when the
 * caller passes `pdf` (§2.5: with a saved PDF layout, or with learning on); otherwise it is refused
 * exactly as before. Asynchronous because PDF reading is. Never throws.
 */
import { readPdfTable } from './pdf.ts';
import { PDF_READER } from './pdf-table.ts';
import type { TableResult } from './table.ts';
import { isPdf, readSpreadsheetTable } from './table.ts';

export interface ReadTableOptions {
  /** Open a PDF, with the password typed for this upload if any. Left out: a PDF is refused, as before. */
  pdf?: { password?: string; maxPages?: number };
}

export async function readStatementTable(
  bytes: Uint8Array,
  opts: ReadTableOptions = {},
): Promise<TableResult> {
  if (!isPdf(bytes)) return readSpreadsheetTable(bytes);
  if (opts.pdf === undefined) {
    return {
      ok: false,
      error: 'unsupported',
      detail: 'PDF statements are not read by learned templates yet',
    };
  }
  const read = await readPdfTable(bytes, opts.pdf);
  if (!read.ok) return { ok: false, error: 'pdf', failure: read.failure, detail: read.detail };
  const { sheet } = read;
  return {
    ok: true,
    table: {
      container: 'pdf_text',
      delimiter: null,
      date1904: false,
      reader: PDF_READER,
      sheets: [sheet.rows],
      pdf: {
        pageStarts: sheet.pageStarts,
        headingRow: sheet.headingRow,
        unclearRows: sheet.unclearRows,
        pageTotalRows: sheet.pageTotalRows,
        dropped: sheet.dropped,
      },
    },
  };
}
