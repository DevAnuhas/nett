/**
 * The PDFs whose sheets must come out cell for cell the same in Node and in Deno
 * (docs/learned-formats.md §7.1, §10): read by pdf-golden.test.ts under vitest and by
 * pdf-golden.deno.ts under `deno test`, both against golden/pdf-sheets.json.
 */
import { readPdfStatementTable } from '../../../src/formats/read-pdf.ts';
import { NOVEMBER, OCTOBER, statementPdf } from './statement-pdfs.ts';

const CASES: { name: string; bytes: () => Uint8Array; password?: string }[] = [
  { name: 'october', bytes: () => statementPdf(OCTOBER) },
  { name: 'november', bytes: () => statementPdf(NOVEMBER) },
  { name: 'november turned', bytes: () => statementPdf(NOVEMBER, { rotate: 90 }) },
  {
    name: 'november locked rc4',
    bytes: () => statementPdf(NOVEMBER, { encrypt: { method: 'rc4-128', userPassword: '000000' } }),
    password: '000000',
  },
  {
    name: 'november locked aes',
    bytes: () => statementPdf(NOVEMBER, { encrypt: { method: 'aes-256', userPassword: '000000' } }),
    password: '000000',
  },
];

/** Every case's table (cells and the reader's facts), keyed by name, as JSON. */
export async function goldenSheets(): Promise<string> {
  const out: Record<string, unknown> = {};
  for (const c of CASES) {
    // oxlint-disable-next-line no-await-in-loop -- one PDF at a time, in a fixed order
    const read = await readPdfStatementTable(
      c.bytes(),
      c.password === undefined ? {} : { password: c.password },
    );
    out[c.name] = read.ok
      ? { sheets: read.table.sheets, pdf: read.table.pdf, reader: read.table.reader }
      : read;
  }
  return `${JSON.stringify(out, null, 1)}\n`;
}
