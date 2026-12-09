/**
 * The deterministic repeat (docs/learned-formats.md §7.1, §10): a synthetic PDF statement's
 * layout is learned once from a recorded answer, then the next month in the same layout is read
 * and checked by code alone, with no model; and a PDF reads exactly as the same statement as CSV.
 */
import { describe, expect, it } from 'vitest';
import { applyStatementTemplate } from '../../src/formats/apply.ts';
import type { ApplyResult } from '../../src/formats/apply.ts';
import { bytesOf } from '../../src/formats/fixtures/statements.ts';
import { readPdfStatementTable } from '../../src/formats/read-pdf.ts';
import type { StatementTable } from '../../src/formats/table.ts';
import { validateLearnedStatement } from '../../src/formats/validate.ts';
import type { ParsedStatement } from '../../src/types.ts';
import { learn, learnTable, OPTS, passed, TODAY } from './support/learn-kit.ts';
import {
  NOVEMBER,
  OCTOBER,
  STATEMENT_PDF_LAYOUT,
  statementCsv,
  statementPdf,
} from './support/statement-pdfs.ts';

async function pdfTable(bytes: Uint8Array, password?: string): Promise<StatementTable> {
  const read = await readPdfStatementTable(bytes, password === undefined ? {} : { password });
  if (!read.ok) throw new Error(`${read.error}: ${read.detail}`);
  return read.table;
}

function readOk(read: ApplyResult): Extract<ApplyResult, { ok: true }> {
  if (!read.ok) throw new Error(JSON.stringify(read));
  return read;
}

function comparable(statement: ParsedStatement): Omit<ParsedStatement, 'format'> {
  const { format: _format, ...rest } = statement;
  return rest;
}

describe('a PDF layout learned once', () => {
  it('reads and checks the next month with no model', async () => {
    const { template } = passed(learnTable(await pdfTable(statementPdf(OCTOBER)), STATEMENT_PDF_LAYOUT));
    const read = readOk(applyStatementTemplate(template, await pdfTable(statementPdf(NOVEMBER)), OPTS));
    expect(validateLearnedStatement(read.statement, read.facts, { today: TODAY })).toBeNull();
    expect(read.statement.rows.map((r) => r.amount)).toStrictEqual([-240_000, 15_000_000, -85_000, -5000]);
    expect(read.statement.closing).toBe(31_040_000);
  });

  it('reads a turned or locked copy of the same layout the same way', async () => {
    const { template } = passed(learnTable(await pdfTable(statementPdf(OCTOBER)), STATEMENT_PDF_LAYOUT));
    const plain = applyStatementTemplate(template, await pdfTable(statementPdf(NOVEMBER)), OPTS);
    const turned = applyStatementTemplate(
      template,
      await pdfTable(statementPdf(NOVEMBER, { rotate: 90 })),
      OPTS,
    );
    const locked = applyStatementTemplate(
      template,
      await pdfTable(
        statementPdf(NOVEMBER, { encrypt: { method: 'aes-256', userPassword: '000000' } }),
        '000000',
      ),
      OPTS,
    );
    expect(turned).toStrictEqual(plain);
    expect(locked).toStrictEqual(plain);
  });

  it('reads a PDF exactly as the same statement exported as CSV', async () => {
    const fromPdf = passed(learnTable(await pdfTable(statementPdf(OCTOBER)), STATEMENT_PDF_LAYOUT)).statement;
    const fromCsv = passed(learn(bytesOf(statementCsv(OCTOBER)), STATEMENT_PDF_LAYOUT)).statement;
    expect(comparable(fromPdf)).toStrictEqual(comparable(fromCsv));
    expect(fromPdf.format).toBe('learned-pdf_text-v1');
  });
});
