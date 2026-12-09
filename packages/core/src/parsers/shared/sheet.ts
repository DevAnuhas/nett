/**
 * Spreadsheet pieces shared by statement readers (the Sampath plug-in and learned formats): the
 * workbook loader and the numeric-cell amount. Pure, never throw.
 *
 * XLSX/ODS are read with SheetJS from bytes only (no fs, Node + Deno), and only after checkZip has
 * validated the archive (SheetJS hangs on some truncated ZIPs). Anything that is not a ZIP is read
 * as CSV text with Nett's own reader. Legacy binary .xls is refused (SheetJS's CFB reader is another
 * unguarded surface).
 */
// @deno-types="https://cdn.sheetjs.com/xlsx-0.20.3/package/types/index.d.ts"
import { read, utils } from 'xlsx';
// @deno-types="https://cdn.sheetjs.com/xlsx-0.20.3/package/types/index.d.ts"
import type { WorkBook } from 'xlsx';
import { exponent, isCurrency } from '../../money.ts';
import type { Currency, Minor, StatementParseResult } from '../../types.ts';
import { tryParseAmount } from './amount.ts';
import { parseCsv } from './csv.ts';
import type { CsvDelimiter } from './csv.ts';
import { fail, isZip } from './statement.ts';
import { collapseSpaces, decodeText } from './text.ts';
import { checkZip } from './zip.ts';

export type Cell = string | number | boolean | Date | null;

/** Every sheet as rows of cells. A CSV file is one sheet. */
export interface Book {
  sheets: Cell[][][];
  date1904: boolean;
  /** 'xlsx' for a ZIP workbook, 'csv' for text. */
  container: 'xlsx' | 'csv';
  /** Per sheet: hidden or very hidden in the workbook (never true for CSV). */
  hidden: boolean[];
}

/** A cell as trimmed, single-spaced text ('' for empty cells and dates SheetJS made objects of). */
export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return '';
  return collapseSpaces(String(cell));
}

/** Old binary Excel (Compound File Binary): D0 CF 11 E0. */
export function isCfb(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 208 && bytes[1] === 207 && bytes[2] === 17 && bytes[3] === 224;
}

/**
 * Every sheet as rows of cells, or a failure. Only validated ZIPs reach SheetJS. `sheetRows` reads
 * only the first rows of each sheet (a cheap sniff); `delimiter` applies to text files only.
 */
export function loadBook(
  bytes: Uint8Array,
  opts: { sheetRows?: number; delimiter?: CsvDelimiter } = {},
): Book | StatementParseResult {
  if (isCfb(bytes)) return fail('unsupported_format', 'legacy .xls file: export the statement as .xlsx');
  if (!isZip(bytes)) {
    return {
      sheets: [parseCsv(decodeText(bytes), opts.delimiter)],
      date1904: false,
      container: 'csv',
      hidden: [false],
    };
  }
  const zip = checkZip(bytes);
  if (!zip.ok) return fail('unreadable', `not a valid XLSX file: ${zip.reason}`);
  const wb: WorkBook = read(bytes, {
    type: 'array',
    cellDates: false,
    ...(opts.sheetRows === undefined ? {} : { sheetRows: opts.sheetRows }),
  });
  const loaded = wb.SheetNames.flatMap((name, i) => {
    const ws = wb.Sheets[name];
    const hidden = (wb.Workbook?.Sheets?.[i]?.Hidden ?? 0) !== 0;
    return ws
      ? [
          {
            rows: utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: false }),
            hidden,
          },
        ]
      : [];
  });
  return {
    sheets: loaded.map((r) => r.rows),
    date1904: wb.Workbook?.WBProps?.date1904 === true,
    container: 'xlsx',
    hidden: loaded.map((r) => r.hidden),
  };
}

/** How far a numeric cell may sit from a value with the currency's decimals (binary float noise). */
const NUMERIC_CELL_TOLERANCE = { numerator: 1n, denominator: 1_000_000n }; // 1e-6

/**
 * A numeric cell is a binary double, so 12,345.67 can arrive as 12345.670000000002. Its shortest
 * decimal form is rounded (half up, in BigInt on the digits: no float arithmetic on the amount) to
 * the currency's decimals and accepted only within 1e-6. Exponent forms (1e21, 1e-7) and anything
 * farther off fail safe (null: a bad row).
 */
export function numericCellAmount(value: number, currency: Currency): Minor | null {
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

/** A printed or numeric amount cell in minor units; null for an empty or unreadable cell. */
export function cellAmount(cell: Cell | undefined, currency: Currency): Minor | null {
  if (typeof cell === 'number') return numericCellAmount(cell, currency);
  const t = cellText(cell);
  return t === '' ? null : tryParseAmount(t, currency);
}
