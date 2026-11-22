/** Quick, honest checks on a picked file before it is uploaded. The server re-checks everything. */

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;
export const STATEMENT_EXTENSIONS = ['csv', 'xlsx', 'xls'] as const;
export const STATEMENT_ACCEPT =
  '.csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';

export type StatementFileCheck = { ok: true; extension: string } | { ok: false; message: string };

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot <= 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

export function checkStatementFile(fileName: string, size: number): StatementFileCheck {
  const extension = extensionOf(fileName);
  if (!STATEMENT_EXTENSIONS.some((e) => e === extension)) {
    const shown = extension === '' ? 'This file' : `A .${extension} file`;
    return {
      ok: false,
      message: `${shown} is not a statement export. Use the CSV or XLSX your bank lets you download.`,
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
  return 'application/octet-stream';
}
