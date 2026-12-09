/**
 * Stored templates (docs/learned-formats.md §3.2, §3.4): a PDF template is read only by the reader
 * that made its cells, and its layout key names that reader; a spreadsheet's key is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { PDF_READER } from '@nett/core/formats/pdf-table.ts';
import { STATEMENT_TEMPLATE_SCHEMA } from '@nett/core/formats/statement-template.ts';
import type { StatementTemplate } from '@nett/core/formats/statement-template.ts';
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import { isStatementTemplate, layoutKey } from '../../../src/formats/templates.ts';

function template(extra: Partial<StatementTemplate>): StatementTemplate {
  return {
    schema: STATEMENT_TEMPLATE_SCHEMA,
    container: 'csv',
    delimiter: ',',
    header: ['date', 'narration', 'debit', 'credit', 'balance'],
    columns: { date: 0, valueDate: null, description: [1], balance: 4 },
    amount: { style: 'debit_credit', out: 2, in: 3 },
    balanceIsOwed: false,
    order: 'oldest_first',
    dateFormat: 'dmy',
    valueDateFormat: null,
    labels: {
      opening: null,
      closing: null,
      totalOut: null,
      totalIn: null,
      accountNumber: null,
      currency: null,
      period: null,
    },
    endMarkers: [],
    currency: { kind: 'account' },
    ...extra,
  };
}

describe('stored templates', () => {
  it('reads a PDF template only with the current reader', () => {
    expect(
      isStatementTemplate(template({ container: 'pdf_text', delimiter: null, reader: PDF_READER }), 1),
    ).toBe(true);
    expect(
      isStatementTemplate(template({ container: 'pdf_text', delimiter: null, reader: 'pdf-0' }), 1),
    ).toBe(false);
    expect(isStatementTemplate(template({ container: 'pdf_text', delimiter: null }), 1)).toBe(false);
  });

  it('keeps a spreadsheet template’s layout key as it was, and names the reader in a PDF’s', async () => {
    const csv = template({});
    await expect(layoutKey(csv)).resolves.toBe(await sha256Hex(JSON.stringify(['csv', ',', csv.header])));
    const pdf = template({ container: 'pdf_text', delimiter: null, reader: PDF_READER });
    await expect(layoutKey(pdf)).resolves.toBe(
      await sha256Hex(JSON.stringify(['pdf_text', null, PDF_READER, pdf.header])),
    );
  });
});
