import { describe, expect, it } from 'vitest';
import { checkStatementFile, extensionOf, MAX_STATEMENT_BYTES, mimeTypeFor } from './statement-file.ts';

describe('checkStatementFile', () => {
  it.each(['combank-2026-11.csv', 'Statement.XLSX', 'old.xls'])('accepts %s', (name) => {
    expect(checkStatementFile(name, 2048).ok).toBe(true);
  });

  it('names the wrong format plainly', () => {
    expect(checkStatementFile('statement.pdf', 2048)).toStrictEqual({
      ok: false,
      message: 'A .pdf file is not a statement export. Use the CSV or XLSX your bank lets you download.',
    });
  });

  it('handles files without an extension', () => {
    const result = checkStatementFile('statement', 2048);
    expect(result).toHaveProperty('message', expect.stringMatching(/^This file is not a statement export/u));
  });

  it('rejects empty and oversized files', () => {
    expect(checkStatementFile('a.csv', 0).ok).toBe(false);
    expect(checkStatementFile('a.csv', MAX_STATEMENT_BYTES).ok).toBe(true);
    expect(checkStatementFile('a.csv', MAX_STATEMENT_BYTES + 1).ok).toBe(false);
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
    expect(mimeTypeFor('bin', '')).toBe('application/octet-stream');
  });
});
