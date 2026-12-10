/**
 * Who opens a PDF (docs/learned-formats.md §2.5, §7.1): `readStatementTable` refuses it exactly as
 * before, whatever is in it, so a caller that imports only read.ts can never open one; only
 * `readPdfStatementTable` (read-pdf.ts, the web and the PDF function) reads it.
 */
import { describe, expect, it } from 'vitest';
import { bytesOf, SAMPLE_BANK_CSV } from '../../src/formats/fixtures/statements.ts';
import { readStatementTable } from '../../src/formats/read.ts';
import { readPdfStatementTable } from '../../src/formats/read-pdf.ts';
import { OCTOBER, statementPdf } from './support/statement-pdfs.ts';

describe('readStatementTable', () => {
  it('refuses a PDF as before, even a readable one', async () => {
    await expect(readStatementTable(statementPdf(OCTOBER))).resolves.toStrictEqual({
      ok: false,
      error: 'unsupported',
      detail: 'PDF statements are not read by learned templates yet',
    });
  });

  it('reads a CSV as one sheet', async () => {
    await expect(readStatementTable(bytesOf(SAMPLE_BANK_CSV))).resolves.toMatchObject({
      ok: true,
      table: { container: 'csv', reader: null, pdf: null },
    });
  });
});

describe('readPdfStatementTable', () => {
  it('reads a text PDF as one sheet, with the reader that cut it and its page facts', async () => {
    await expect(readPdfStatementTable(statementPdf(OCTOBER))).resolves.toMatchObject({
      ok: true,
      table: { container: 'pdf_text', reader: 'pdf-1', pdf: { pageStarts: [0, expect.any(Number)] } },
    });
  });

  it('answers a locked PDF as locked, naming no password', async () => {
    const locked = statementPdf(OCTOBER, { encrypt: { method: 'rc4-128', userPassword: '000000' } });
    await expect(readPdfStatementTable(locked)).resolves.toMatchObject({
      ok: false,
      error: 'pdf',
      failure: 'locked',
    });
  });
});
