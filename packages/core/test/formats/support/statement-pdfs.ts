/**
 * Synthetic two-page statement PDFs for tests (docs/learned-formats.md §10): an invented bank,
 * invented merchants and numbers, a heading repeated on each page, the address block and a dated
 * footer on every page, a balance carried over between pages, and a printed closing. Two months
 * of the same layout, and the same October statement as a CSV, for comparing readings.
 */
import type { StatementLayoutOutput } from '../../../src/formats/statement-template.ts';
import { writePdf } from './pdf-writer.ts';
import type { PageSpec, PdfSpec, TextRun } from './pdf-writer.ts';

interface Payment {
  date: string;
  text: string;
  out?: string;
  in?: string;
  balance: string;
}

interface Month {
  period: string;
  opening: string;
  closing: string;
  first: Payment[];
  carried: string;
  second: Payment[];
}

export const OCTOBER: Month = {
  period: '01/10/2026 to 31/10/2026',
  opening: '25,000.00',
  first: [
    { date: '02/10/2026', text: 'SAMPLE GROCER COLOMBO', out: '1,250.00', balance: '23,750.00' },
    { date: '05/10/2026', text: 'SALARY SAMPLE EMPLOYER', in: '150,000.00', balance: '173,750.00' },
    { date: '06/10/2026', text: 'TRANSFER TO K SAMPLE', out: '10,000.00', balance: '163,750.00' },
  ],
  carried: '163,750.00',
  second: [{ date: '13/10/2026', text: 'SERVICE CHARGE', out: '50.00', balance: '163,700.00' }],
  closing: '163,700.00',
};

export const NOVEMBER: Month = {
  period: '01/11/2026 to 30/11/2026',
  opening: '163,700.00',
  first: [
    { date: '03/11/2026', text: 'SAMPLE PHARMACY KANDY', out: '2,400.00', balance: '161,300.00' },
    { date: '05/11/2026', text: 'SALARY SAMPLE EMPLOYER', in: '150,000.00', balance: '311,300.00' },
    { date: '09/11/2026', text: 'SAMPLE CAFE GALLE', out: '850.00', balance: '310,450.00' },
  ],
  carried: '310,450.00',
  second: [{ date: '20/11/2026', text: 'SERVICE CHARGE', out: '50.00', balance: '310,400.00' }],
  closing: '310,400.00',
};

const COL = { date: 40, value: 100, narration: 160, out: 350, in: 430, balance: 520 };
const t = (text: string, x: number, y: number): TextRun => ({ text, x, y, size: 9 });
const right = (text: string, edge: number, y: number): TextRun => t(text, edge - text.length * 4.5, y);

function heading(y: number): TextRun[] {
  return [
    t('Date', COL.date, y),
    t('Value Date', COL.value, y),
    t('Narration', COL.narration, y),
    t('Debit', 325, y),
    t('Credit', 405, y),
    t('Balance', 488, y),
  ];
}

function payment(p: Payment, y: number): TextRun[] {
  return [
    t(p.date, COL.date, y),
    t(p.date, COL.value, y),
    t(p.text, COL.narration, y),
    ...(p.out === undefined ? [] : [right(p.out, COL.out, y)]),
    ...(p.in === undefined ? [] : [right(p.in, COL.in, y)]),
    right(p.balance, COL.balance, y),
  ];
}

function furniture(page: number): TextRun[] {
  return [
    t('Lanka Sample Bank PLC', 40, 40),
    t('1 Sample Road, Colombo', 40, 52),
    t('Generated on 01/12/2026 10:32', 40, 800),
    t(`Page ${page} of 2`, 270, 815),
  ];
}

function pages(m: Month): PageSpec[] {
  const first: TextRun[] = [
    ...furniture(1),
    t('Account Number: 1000222333', 40, 80),
    t('Currency: LKR', 40, 92),
    t(`Statement Period: ${m.period}`, 40, 104),
    t(`Opening Balance: ${m.opening}`, 40, 116),
    ...heading(140),
    ...m.first.flatMap((p, i) => payment(p, 155 + i * 15)),
    t('Balance C/F', COL.narration, 155 + m.first.length * 15),
    right(m.carried, COL.balance, 155 + m.first.length * 15),
  ];
  const second: TextRun[] = [
    ...furniture(2),
    ...heading(140),
    t('Balance B/F', COL.narration, 155),
    right(m.carried, COL.balance, 155),
    ...m.second.flatMap((p, i) => payment(p, 170 + i * 15)),
    t('Closing Balance:', COL.date, 170 + m.second.length * 15),
    right(m.closing, COL.balance, 170 + m.second.length * 15),
  ];
  return [{ texts: first }, { texts: second }];
}

/** The month as a PDF statement, optionally turned or locked. */
export function statementPdf(m: Month, opts: Pick<PdfSpec, 'encrypt'> & { rotate?: 90 } = {}): Uint8Array {
  // A turned page is stored landscape, so it shows portrait like the others.
  const turned = (p: PageSpec): PageSpec =>
    opts.rotate === undefined ? p : { ...p, rotate: opts.rotate, width: 842, height: 595 };
  return writePdf({
    pages: pages(m).map((p) => turned(p)),
    ...(opts.encrypt === undefined ? {} : { encrypt: opts.encrypt }),
  });
}

function csvLine(p: Payment): string {
  return [p.date, p.date, p.text, `"${p.out ?? ''}"`, `"${p.in ?? ''}"`, `"${p.balance}"`].join(',');
}

/** The same month as a CSV export, for comparing the two readings. */
export function statementCsv(m: Month): string {
  return [
    'Lanka Sample Bank PLC',
    '1 Sample Road, Colombo',
    'Account Number:,1000222333',
    'Currency:,LKR',
    `Statement Period:,${m.period}`,
    `Opening Balance:,"${m.opening}"`,
    'Date,Value Date,Narration,Debit,Credit,Balance',
    ...m.first.map((p) => csvLine(p)),
    ...m.second.map((p) => csvLine(p)),
    `Closing Balance:,,,,,"${m.closing}"`,
    '',
  ].join('\n');
}

/** What a careful model answers for this layout's sample (recorded, synthetic). */
export const STATEMENT_PDF_LAYOUT: StatementLayoutOutput = {
  is_statement: true,
  header_row: 6,
  date_column: 0,
  value_date_column: 1,
  description_columns: [2],
  amount_style: 'debit_credit',
  amount_column: null,
  negative_means: null,
  money_out_column: 3,
  money_in_column: 4,
  type_column: null,
  money_out_markers: [],
  money_in_markers: [],
  balance_column: 5,
  balance_is_owed: false,
  newest_first: false,
  labels: {
    opening: 'Opening Balance',
    closing: 'Closing Balance',
    total_out: null,
    total_in: null,
    account_number: 'Account Number',
    currency: 'Currency',
    period: 'Statement Period',
  },
  end_markers: [],
  currency_code: null,
};
