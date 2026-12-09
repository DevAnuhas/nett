/**
 * A PDF statement as a table (docs/learned-formats.md §7.1): its text layer cut into one sheet by
 * `pdfSheet`, with the facts apply checks at page breaks. Only the web (in-process) and the PDF
 * function import this module, so only they carry PDF.js (§7.1, the bundle); everything else is
 * handed the table. Whether a PDF may be opened at all is the caller's (§2.5). Never throws.
 */
import { readPdfTable } from './pdf.ts';
import { PDF_READER } from './pdf-table.ts';
import type { TableResult } from './table.ts';

export interface PdfReadOptions {
  /** The password typed for this upload, used for this read only. */
  password?: string;
  maxPages?: number;
}

export async function readPdfStatementTable(
  bytes: Uint8Array,
  opts: PdfReadOptions = {},
): Promise<TableResult> {
  const read = await readPdfTable(bytes, opts);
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
