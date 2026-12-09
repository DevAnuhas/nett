import { describe, expect, it } from 'vitest';
import {
  ACTION_BODY_LIMIT_BYTES,
  checkStatementFile,
  extensionOf,
  MAX_STATEMENT_BYTES,
  mimeTypeFor,
  statementAccept,
} from './statement-file.ts';

const SPREADSHEETS_ONLY = { pdf: false };
const WITH_PDFS = { pdf: true };

describe('checkStatementFile', () => {
  it.each(['combank-2026-11.csv', 'Statement.XLSX', 'old.xls'])('accepts %s', (name) => {
    expect(checkStatementFile(name, 2048, SPREADSHEETS_ONLY).ok).toBe(true);
  });

  it('names a PDF as not a statement export while PDFs aren’t read, in today’s words', () => {
    expect(checkStatementFile('statement.pdf', 2048, SPREADSHEETS_ONLY)).toStrictEqual({
      ok: false,
      message: 'A .pdf file is not a statement export. Use the CSV or XLSX your bank lets you download.',
    });
  });

  it('takes a PDF when this person’s PDFs are read, and names PDFs among the kinds it takes', () => {
    expect(checkStatementFile('Statement.PDF', 2048, WITH_PDFS)).toStrictEqual({
      ok: true,
      extension: 'pdf',
    });
    expect(checkStatementFile('statement.txt', 2048, WITH_PDFS)).toStrictEqual({
      ok: false,
      message: 'A .txt file is not a statement export. Use the CSV, XLSX or PDF your bank lets you download.',
    });
  });

  it('handles files without an extension', () => {
    const result = checkStatementFile('statement', 2048, SPREADSHEETS_ONLY);
    expect(result).toHaveProperty('message', expect.stringMatching(/^This file is not a statement export/u));
  });

  it('rejects empty and oversized files', () => {
    expect(checkStatementFile('a.csv', 0, SPREADSHEETS_ONLY).ok).toBe(false);
    expect(checkStatementFile('a.csv', MAX_STATEMENT_BYTES, SPREADSHEETS_ONLY).ok).toBe(true);
    expect(checkStatementFile('a.pdf', MAX_STATEMENT_BYTES + 1, WITH_PDFS)).toStrictEqual({
      ok: false,
      message: 'This file is larger than 5 MB. Export one month or one account at a time.',
    });
  });

  it('leaves the form room under the action’s body limit: the largest file plus its fields fits', () => {
    // The fields besides the file: a 128-character password, an account id, the answers, and the
    // multipart boundaries around each, generously.
    const fields = 16_384;
    expect(MAX_STATEMENT_BYTES + fields).toBeLessThan(ACTION_BODY_LIMIT_BYTES);
  });
});

describe('statementAccept', () => {
  it('offers PDFs in the picker only when they are read', () => {
    expect(statementAccept(SPREADSHEETS_ONLY)).not.toContain('pdf');
    expect(statementAccept(WITH_PDFS)).toContain('.pdf,application/pdf');
  });
});

describe('extensionOf / mimeTypeFor', () => {
  it('reads the last extension only', () => {
    expect(extensionOf('nov.2026.CSV')).toBe('csv');
    expect(extensionOf('.csv')).toBe('');
  });

  it('keeps a declared type and fills in a missing one', () => {
    expect(mimeTypeFor('csv', 'text/plain')).toBe('text/plain');
    expect(mimeTypeFor('xlsx', '')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(mimeTypeFor('pdf', '')).toBe('application/pdf');
    expect(mimeTypeFor('bin', '')).toBe('application/octet-stream');
  });
});
