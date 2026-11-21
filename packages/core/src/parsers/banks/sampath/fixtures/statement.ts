/**
 * Writes synthetic Sampath statement XLSX files in the export layout (docs/bank-formats.md):
 * metadata rows, then 'Tran Date | Particulars | DR/CR | Amount | Balance' with signed amount
 * strings and balances carrying a leading space. Deterministic bytes for the same input.
 * Used by parser tests and scripts/gen-scenarios.ts. Synthetic data only.
 */
// @deno-types="https://cdn.sheetjs.com/xlsx-0.20.3/package/types/index.d.ts"
import { utils, write } from 'xlsx';
// @deno-types="https://cdn.sheetjs.com/xlsx-0.20.3/package/types/index.d.ts"
import type { CellObject, WorkSheet } from 'xlsx';
import { formatPlain } from '../../../../money.ts';
import type { Currency, Minor } from '../../../../types.ts';
import type { LocalDateTime } from '../../../shared/dates.ts';

export interface SampathXlsxRow {
  txnDate: string; // YYYY-MM-DD
  description: string;
  amount: Minor; // signed: + credit, - debit
  /** Print this balance instead of the computed one (to build deliberately broken files). */
  printedBalance?: Minor;
}

export interface SampathXlsxSpec {
  accountNumber: string;
  holderName: string;
  address: string;
  currency: Currency;
  periodStart: string; // YYYY-MM-DD
  periodEnd: string;
  generatedAt: LocalDateTime;
  /** Balance before the first row (the file itself has no opening row). */
  opening: Minor;
  rows: readonly SampathXlsxRow[];
  /** 'label-value': 'Name:' and the value in two cells (default); 'single-cell': one padded cell. */
  layout?: 'label-value' | 'single-cell';
  /** Write dates as Excel dates and amounts as numbers instead of text (a layout variant). */
  numericCells?: boolean;
}

export interface SampathXlsxOutput {
  bytes: Uint8Array;
  closing: Minor;
  balances: Minor[];
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
/**
 * Built-in Excel formats only (ids 14 and 4). SheetJS keeps custom formats in a process-wide
 * table, so one custom format would change the bytes of every later file written in the same
 * process (and break byte-for-byte fixture checks under vitest isolate: false).
 */
const BUILTIN_DATE_FORMAT = 'm/d/yy';
const BUILTIN_AMOUNT_FORMAT = '#,##0.00';
const MS_PER_DAY = 86_400_000;

/** '2026-11-02' -> '02-11-2026' */
export function sampathDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

function signed(minor: Minor, currency: Currency): string {
  return `${minor < 0 ? '-' : ''}${formatPlain(minor, currency)}`;
}

/** A decimal string read as a spreadsheet number (encoding only; no money arithmetic). */
function sheetNumber(minor: Minor, currency: Currency): number {
  return Number(signed(minor, currency).replaceAll(',', ''));
}

function dateCell(iso: string, numeric: boolean): CellObject {
  if (!numeric) return { t: 's', v: sampathDate(iso) };
  const [y, m, d] = iso.split('-').map(Number);
  const serial = (Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) - EXCEL_EPOCH) / MS_PER_DAY;
  return { t: 'n', v: serial, z: BUILTIN_DATE_FORMAT };
}

function meta(label: string, value: string, layout: 'label-value' | 'single-cell'): string[] {
  return layout === 'single-cell' ? [`${label.padEnd(18, ' ')}${value}`] : [label, value];
}

export function writeSampathXlsx(spec: SampathXlsxSpec): SampathXlsxOutput {
  const { currency } = spec;
  const layout = spec.layout ?? 'label-value';
  const numeric = spec.numericCells === true;
  const g = spec.generatedAt;
  const generated = `${two(g.day)}-${two(g.month)}-${g.year} ${two(g.hour)}:${two(g.minute)}:${two(g.second)}`;
  const head: string[][] = [
    ['Sampath Vishwa Internet Banking - Account Statement'],
    meta('Name:', spec.holderName, layout),
    meta('Address:', spec.address, layout),
    meta('Account Number:', spec.accountNumber, layout),
    meta('Statement Period:', `${sampathDate(spec.periodStart)} to ${sampathDate(spec.periodEnd)}`, layout),
    meta('Generated Date:', generated, layout),
    meta('Currency:', currency, layout),
    [],
    ['Tran Date', 'Particulars', 'DR/CR', 'Amount', 'Balance'],
  ];
  const ws: WorkSheet = utils.aoa_to_sheet(head);
  let running = spec.opening;
  const balances: Minor[] = [];
  const body: CellObject[][] = spec.rows.map((row) => {
    running += row.amount;
    balances.push(running);
    const printed = row.printedBalance ?? running;
    return [
      dateCell(row.txnDate, numeric),
      { t: 's', v: row.description },
      { t: 's', v: row.amount < 0 ? 'D' : 'C' },
      numeric
        ? { t: 'n', v: sheetNumber(row.amount, currency), z: BUILTIN_AMOUNT_FORMAT }
        : { t: 's', v: signed(row.amount, currency) },
      numeric
        ? { t: 'n', v: sheetNumber(printed, currency), z: BUILTIN_AMOUNT_FORMAT }
        : { t: 's', v: ` ${signed(printed, currency)}` },
    ];
  });
  utils.sheet_add_aoa(ws, body, { origin: head.length });
  const wb = utils.book_new();
  utils.book_append_sheet(wb, ws, 'Statement');
  wb.Props = { CreatedDate: new Date(Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute, g.second)) };
  const out: unknown = write(wb, { type: 'array', bookType: 'xlsx', compression: true });
  if (!(out instanceof ArrayBuffer)) throw new TypeError('SheetJS did not return an ArrayBuffer');
  return { bytes: new Uint8Array(out), closing: running, balances };
}
