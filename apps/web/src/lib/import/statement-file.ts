/** Quick, honest checks on a picked file before it is uploaded. The server re-checks everything. */

/**
 * The largest file the picker sends: 5 MB, under the Server Action's 5 MiB body limit
 * (next.config.ts) by enough for the form's other fields (the account, a PDF's password, the
 * answers), so a file the picker takes never fails at the action with an unclear error.
 */
export const MAX_STATEMENT_BYTES = 5_000_000;

/** The Server Action's body limit (next.config.ts `bodySizeLimit: '5mb'`), for the headroom test. */
export const ACTION_BODY_LIMIT_BYTES = 5 * 1024 * 1024;

const SPREADSHEETS = ['csv', 'xlsx', 'xls'] as const;
const SPREADSHEET_ACCEPT =
  '.csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';

/**
 * Whether this person's picker takes PDFs (docs/learned-formats.md §2.5, §8.3): while learning is
 * on, or when they have a saved PDF layout. The page learns which from the server when it loads.
 */
export interface StatementFiles {
  pdf: boolean;
}

export function statementExtensions(files: StatementFiles): readonly string[] {
  return files.pdf ? [...SPREADSHEETS, 'pdf'] : SPREADSHEETS;
}

/** The file input's `accept`. */
export function statementAccept(files: StatementFiles): string {
  return files.pdf ? `${SPREADSHEET_ACCEPT},.pdf,application/pdf` : SPREADSHEET_ACCEPT;
}

export type StatementFileCheck = { ok: true; extension: string } | { ok: false; message: string };

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot <= 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

export function checkStatementFile(
  fileName: string,
  size: number,
  files: StatementFiles,
): StatementFileCheck {
  const extension = extensionOf(fileName);
  if (!statementExtensions(files).includes(extension)) {
    const shown = extension === '' ? 'This file' : `A .${extension} file`;
    const kinds = files.pdf ? 'CSV, XLSX or PDF' : 'CSV or XLSX';
    return {
      ok: false,
      message: `${shown} is not a statement export. Use the ${kinds} your bank lets you download.`,
    };
  }
  if (size === 0) {
    return { ok: false, message: 'This file is empty. Download the statement again and retry.' };
  }
  if (size > MAX_STATEMENT_BYTES) {
    return {
      ok: false,
      message: 'This file is larger than 5 MB. Export one month or one account at a time.',
    };
  }
  return { ok: true, extension };
}

export function mimeTypeFor(extension: string, declared: string): string {
  if (declared !== '') return declared;
  if (extension === 'csv') return 'text/csv';
  if (extension === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (extension === 'xls') return 'application/vnd.ms-excel';
  if (extension === 'pdf') return 'application/pdf';
  return 'application/octet-stream';
}
