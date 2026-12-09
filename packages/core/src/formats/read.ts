/**
 * A statement file as a table, whatever its container (docs/learned-formats.md §7): spreadsheets
 * and CSV. A PDF is refused here exactly as before: it is opened only by `readPdfStatementTable`
 * (read-pdf.ts), which only the web and the PDF function import, so no other bundle carries PDF.js
 * (§7.1). Asynchronous because PDF reading is. Never throws.
 */
import type { TableResult } from './table.ts';
import { isPdf, readSpreadsheetTable } from './table.ts';

export async function readStatementTable(bytes: Uint8Array): Promise<TableResult> {
  if (isPdf(bytes)) {
    return {
      ok: false,
      error: 'unsupported',
      detail: 'PDF statements are not read by learned templates yet',
    };
  }
  return readSpreadsheetTable(bytes);
}
