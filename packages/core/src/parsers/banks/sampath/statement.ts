/**
 * Sampath statement export (XLSX, single sheet, may span months). Layout in docs/bank-formats.md:
 *
 *   Sampath Vishwa Internet Banking - Account Statement
 *   Account Number:   100000000001
 *   Statement Period: 01-08-2026 to 30-11-2026
 *   Currency:         LKR
 *   Tran Date | Particulars | DR/CR | Amount | Balance
 *   02-11-2026 | Fee:Service Charge01-10-2026 TO 31-10-2026 | D | -50.00 | 150.00
 *
 * No opening row: opening = first balance - first amount; closing = last balance.
 *
 * Containers: XLSX/ODS are read with SheetJS from bytes only (no fs, Node + Deno), and only after
 * checkZip has validated the archive (SheetJS hangs on some truncated ZIPs). The same layout
 * re-saved as CSV is read with our own CSV reader. Legacy binary .xls is refused (never seen from
 * Sampath; SheetJS's CFB reader is another unguarded surface).
 */
// @deno-types="https://cdn.sheetjs.com/xlsx-0.20.3/package/types/index.d.ts"
import { read, utils } from 'xlsx';
// @deno-types="https://cdn.sheetjs.com/xlsx-0.20.3/package/types/index.d.ts"
import type { WorkBook } from 'xlsx';
import { exponent, isCurrency } from '../../../money.ts';
import type { Currency, Minor, ParsedStatement, StatementParseResult, StatementRow } from '../../../types.ts';
import { tryParseAmount } from '../../shared/amount.ts';
import { parseCsv } from '../../shared/csv.ts';
import { excelSerialToIsoDate, parseStatementDate } from '../../shared/dates.ts';
import {
  MAX_STATEMENT_BYTES,
  derivedClosing,
  derivedOpening,
  errorDetail,
  fail,
  isZip,
  periodOf,
} from '../../shared/statement.ts';
import { collapseSpaces, decodeText } from '../../shared/text.ts';
import { checkZip } from '../../shared/zip.ts';

export const SAMPATH_XLSX_FORMAT = 'sampath-xlsx-v1';
const SNIFF_ROWS = 60;

type Cell = string | number | boolean | Date | null;

interface Columns {
  date: number;
  particulars: number;
  drcr: number;
  amount: number;
  balance: number;
}

interface Sheet {
  rows: Cell[][];
  headerAt: number;
  columns: Columns;
}

function text(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return '';
  return collapseSpaces(String(cell));
}

function columnsOf(row: readonly Cell[]): Columns | null {
  const names = row.map((c) => text(c).toLowerCase());
  const find = (...options: string[]): number => names.findIndex((n) => options.includes(n));
  const columns = {
    date: find('tran date', 'transaction date', 'txn date'),
    particulars: find('particulars', 'description'),
    drcr: find('dr/cr', 'dr / cr', 'cr/dr'),
    amount: find('amount'),
    balance: find('balance'),
  };
  return columns.date === -1 || columns.particulars === -1 || columns.amount === -1 || columns.balance === -1
    ? null
    : columns;
}

/** Old binary Excel (Compound File Binary): D0 CF 11 E0. */
function isCfb(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 208 && bytes[1] === 207 && bytes[2] === 17 && bytes[3] === 224;
}

interface Book {
  sheets: Cell[][][];
  date1904: boolean;
}

/** Every sheet as rows of cells, or an error. Only validated ZIPs reach SheetJS. */
function loadBook(bytes: Uint8Array, sheetRows?: number): Book | StatementParseResult {
  if (isCfb(bytes)) return fail('unsupported_format', 'legacy .xls file: export the statement as .xlsx');
  if (!isZip(bytes)) return { sheets: [parseCsv(decodeText(bytes))], date1904: false };
  const zip = checkZip(bytes);
  if (!zip.ok) return fail('unreadable', `not a valid XLSX file: ${zip.reason}`);
  const wb: WorkBook = read(bytes, {
    type: 'array',
    cellDates: false,
    ...(sheetRows === undefined ? {} : { sheetRows }),
  });
  const sheets = wb.SheetNames.flatMap((name) => {
    const ws = wb.Sheets[name];
    return ws
      ? [utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false })]
      : [];
  });
  return { sheets, date1904: wb.Workbook?.WBProps?.date1904 === true };
}

function findSheet(book: Book): Sheet | null {
  for (const rows of book.sheets) {
    for (const [headerAt, row] of rows.entries()) {
      const columns = columnsOf(row);
      if (columns) return { rows, headerAt, columns };
    }
  }
  return null;
}

/** Content check: a 'Tran Date | Particulars | ... | Amount | Balance' row near the top. */
export function sniffSampathStatement(_fileName: string, bytes: Uint8Array): boolean {
  try {
    if (bytes.length === 0 || bytes.length > MAX_STATEMENT_BYTES) return false;
    const book = loadBook(bytes, SNIFF_ROWS);
    return !('ok' in book) && findSheet(book) !== null;
  } catch {
    return false;
  }
}

interface Meta {
  accountNumber: string | null;
  currency: string | null;
  period: { start: string; end: string } | null | 'bad';
}

const ACCOUNT = /^account\s*(?:number|no\.?)\s*:?\s*(?<n>[\d -]{4,})$/iu;
const CURRENCY = /^currency\s*:?\s*(?<c>\S+)$/iu;
const PERIOD = /^statement\s+period\s*:?\s*(?<from>\S+)\s*(?:to|-)\s*(?<to>\S+)$/iu;

function readMeta(rows: readonly Cell[][]): Meta {
  const meta: Meta = { accountNumber: null, currency: null, period: null };
  for (const row of rows) {
    const line = row
      .map((c) => text(c))
      .filter((t) => t !== '')
      .join(' ');
    const account = ACCOUNT.exec(line)?.groups?.n;
    const currency = CURRENCY.exec(line)?.groups?.c;
    const period = PERIOD.exec(line)?.groups;
    if (account !== undefined) meta.accountNumber = account.replaceAll(/[\s-]/gu, '');
    if (currency !== undefined) meta.currency = currency.toUpperCase();
    if (period) {
      const start = parseStatementDate(period.from ?? '');
      const end = parseStatementDate(period.to ?? '');
      meta.period = start === null || end === null || end < start ? 'bad' : { start, end };
    }
  }
  return meta;
}

function dateOf(cell: Cell | undefined, date1904: boolean): string | null {
  if (typeof cell === 'number') return excelSerialToIsoDate(cell, date1904);
  return parseStatementDate(text(cell));
}

/** How far a numeric cell may sit from a value with the currency's decimals (binary float noise). */
const NUMERIC_CELL_TOLERANCE = { numerator: 1n, denominator: 1_000_000n }; // 1e-6

/**
 * A numeric cell is a binary double, so 12,345.67 can arrive as 12345.670000000002. Its shortest
 * decimal form is rounded (half up, in BigInt on the digits: no float arithmetic on the amount) to
 * the currency's decimals and accepted only within 1e-6. Exponent forms (1e21, 1e-7) and anything
 * farther off fail safe (null: a bad row).
 */
function numericCellAmount(value: number, currency: Currency): Minor | null {
  const printed = String(value);
  const exact = tryParseAmount(printed, currency);
  if (exact !== null) return exact;
  const parts = /^(?<sign>-?)(?<int>\d+)\.(?<frac>\d+)$/u.exec(printed)?.groups;
  if (!parts || !isCurrency(currency)) return null;
  const { sign = '', int = '0', frac = '' } = parts;
  const decimals = exponent(currency);
  if (frac.length <= decimals) return null;
  const digits = BigInt(`${int}${frac}`);
  const scale = 10n ** BigInt(frac.length);
  const step = 10n ** BigInt(frac.length - decimals);
  const remainder = digits % step;
  const up = remainder * 2n >= step;
  const minor = digits / step + (up ? 1n : 0n);
  const off = up ? step - remainder : remainder;
  // off / scale <= 1e-6  <=>  off * denominator <= numerator * scale
  if (off * NUMERIC_CELL_TOLERANCE.denominator > NUMERIC_CELL_TOLERANCE.numerator * scale) return null;
  const signed = Number(sign === '-' ? -minor : minor);
  return Number.isSafeInteger(signed) ? signed : null;
}

function amountOf(cell: Cell | undefined, currency: Currency): Minor | null {
  if (typeof cell === 'number') return numericCellAmount(cell, currency);
  const t = text(cell);
  return t === '' ? null : tryParseAmount(t, currency);
}

/** D/DR -> debit, C/CR -> credit, blank -> use the printed sign, anything else -> invalid. */
function directionOf(cell: Cell | undefined): 'debit' | 'credit' | 'signed' | null {
  const t = text(cell).toUpperCase();
  if (t === '') return 'signed';
  if (t === 'D' || t === 'DR') return 'debit';
  if (t === 'C' || t === 'CR') return 'credit';
  return null;
}

/** DR/CR decides the sign when present; the printed sign is used only without it. */
function signedAmount(printed: Minor, direction: 'debit' | 'credit' | 'signed'): Minor {
  if (direction === 'debit') return -Math.abs(printed);
  if (direction === 'credit') return Math.abs(printed);
  return printed;
}

function readRows(
  sheet: Sheet,
  currency: Currency,
  date1904: boolean,
): StatementRow[] | StatementParseResult {
  const { columns: c } = sheet;
  const rows: StatementRow[] = [];
  for (const [i, row] of sheet.rows.slice(sheet.headerAt + 1).entries()) {
    if (row.every((cell) => text(cell) === '')) continue;
    const txnDate = dateOf(row[c.date], date1904);
    const printed = amountOf(row[c.amount], currency);
    const balance = amountOf(row[c.balance], currency);
    const direction = c.drcr === -1 ? 'signed' : directionOf(row[c.drcr]);
    if (txnDate === null || printed === null || balance === null || direction === null) {
      return fail('bad_row', `data row ${i + 1}: ${row.map((cell) => text(cell)).join(' | ')}`);
    }
    const amount = signedAmount(printed, direction);
    rows.push({
      seq: rows.length,
      txnDate,
      valueDate: null,
      description: text(row[c.particulars]),
      amount: amount === 0 ? 0 : amount,
      balance,
    });
  }
  return rows;
}

function parse(bytes: Uint8Array): StatementParseResult {
  if (bytes.length > MAX_STATEMENT_BYTES) return fail('too_large', `${bytes.length} bytes`);
  if (bytes.length === 0) return fail('not_sampath_statement', 'empty file');
  const book = loadBook(bytes);
  if ('ok' in book) return book;
  const sheet = findSheet(book);
  if (!sheet) {
    return fail('not_sampath_statement', 'no "Tran Date | Particulars | DR/CR | Amount | Balance" row');
  }
  const meta = readMeta(sheet.rows.slice(0, sheet.headerAt));
  if (meta.accountNumber === null) {
    return fail('no_account_header', 'no "Account Number:" line above the table');
  }
  if (meta.currency === null || !isCurrency(meta.currency)) {
    return fail('bad_header', `currency "${meta.currency ?? ''}"`);
  }
  if (meta.period === 'bad') return fail('bad_header', 'statement period is not a valid date range');
  const rows = readRows(sheet, meta.currency, book.date1904);
  if (!Array.isArray(rows)) return rows;
  if (rows.length === 0) return fail('no_rows', 'the statement has no transactions');
  const derived = periodOf(rows);
  const period = meta.period ?? { start: derived.periodStart, end: derived.periodEnd };
  if (derived.periodStart < period.start || derived.periodEnd > period.end) {
    return fail(
      'row_outside_period',
      `rows ${derived.periodStart}..${derived.periodEnd}, period ${period.start}..${period.end}`,
    );
  }
  const opening = derivedOpening(rows);
  const closing = derivedClosing(rows);
  if (opening === null || closing === null) return fail('no_balances', 'rows carry no balances');
  const statement: ParsedStatement = {
    bankCode: 'sampath',
    format: SAMPATH_XLSX_FORMAT,
    account: { kind: 'account_number', value: meta.accountNumber },
    currency: meta.currency,
    periodStart: period.start,
    periodEnd: period.end,
    opening,
    closing,
    openingDerived: true,
    closingDerived: true,
    rows,
  };
  return { ok: true, statement };
}

/** Parses a Sampath statement from bytes. Never throws. */
export function parseSampathStatement(_fileName: string, bytes: Uint8Array): StatementParseResult {
  try {
    return parse(bytes);
  } catch (error) {
    return fail('unreadable', errorDetail(error));
  }
}
