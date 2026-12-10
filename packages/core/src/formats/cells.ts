/**
 * Reading values out of a learned table's cells: amounts with DR/CR markers, and the value printed
 * next to a label ('Opening Balance: 12,000.00', a label cell then its value, or a row of labels
 * over a row of values). Pure, never throw.
 */
import type { Currency, Minor } from '../types.ts';
import { normalizeCurrencyCode } from '../parsers/shared/amount.ts';
import { cellAmount, cellText } from '../parsers/shared/sheet.ts';
import type { StatementTemplate, TemplateAmount, TemplateDraft } from './statement-template.ts';
import type { Cell } from './table.ts';
import { normLabel } from './table.ts';

const MARKED = /^(?:(?<pre>DR|CR)\.?\s*)?(?<num>.*?)(?:\s*(?<post>DR|CR)\.?)?$/iu;

export interface MarkedAmount {
  /** As printed, sign included ('-50.00' is -5000). */
  value: Minor;
  /** A DR/CR printed before or after the number. */
  marker: 'DR' | 'CR' | null;
}

/** '1,250.00', '-1,250.00', '1,250.00 DR', 'CR 50.00', a numeric cell. Null when it does not read. */
export function readMarkedAmount(cell: Cell | undefined, currency: Currency): MarkedAmount | null {
  if (typeof cell === 'number') {
    const value = cellAmount(cell, currency);
    return value === null ? null : { value, marker: null };
  }
  const text = cellText(cell);
  if (text === '') return null;
  const g = MARKED.exec(text)?.groups;
  const num = g?.num ?? '';
  if (num === '') return null;
  const value = cellAmount(num, currency);
  if (value === null) return null;
  const marker = (g?.pre ?? g?.post ?? '').toUpperCase();
  return { value, marker: marker === 'DR' || marker === 'CR' ? marker : null };
}

/** A marked amount as money for the place: DR is out (negative), CR is in, else as printed. */
export function signedByMarker(amount: MarkedAmount): Minor {
  if (amount.marker === 'DR') return -Math.abs(amount.value);
  if (amount.marker === 'CR') return Math.abs(amount.value);
  return amount.value;
}

/** True when the cell's normalised text is the label, or starts with it then a space or a colon. */
export function startsWithLabel(cell: Cell | undefined, label: string): boolean {
  const norm = normLabel(cellText(cell));
  return norm === label || norm.startsWith(`${label} `) || norm.startsWith(`${label}:`);
}

/** The text after the label in the same cell ('Account Number: 8000000001' -> '8000000001'). */
function rest(cell: Cell | undefined, label: string): string {
  const text = cellText(cell);
  return text.length > label.length ? text.slice(label.length).replace(/^[\s:：-]+/u, '') : '';
}

/**
 * The value printed for a label in these rows: after the label in its cell, else the next filled
 * cell to its right, else the cell under it in the next filled row. `read` decides what counts as
 * a value (an amount, an account number); the first candidate it accepts wins.
 */
export function valueForLabel<T>(
  rows: readonly (readonly Cell[])[],
  label: string,
  read: (cell: Cell | undefined) => T | null,
): T | null {
  for (const [r, row] of rows.entries()) {
    for (const [c, cell] of row.entries()) {
      if (!startsWithLabel(cell, label)) continue;
      const same = rest(cell, label);
      const inCell = same === '' ? null : read(same);
      if (inCell !== null) return inCell;
      const right = row.slice(c + 1).find((x) => cellText(x) !== '');
      const beside = right === undefined ? null : read(right);
      if (beside !== null) return beside;
      const below = rows.slice(r + 1).find((x) => x.some((y) => cellText(y) !== ''));
      const under = below === undefined ? null : read(below[c]);
      if (under !== null) return under;
    }
  }
  return null;
}

/** An account number: 4 to 34 letters and digits once spaces and dashes are removed. */
export function readAccountNumber(cell: Cell | undefined): string | null {
  // A long number in a spreadsheet cell may already have lost digits to floating point.
  if (typeof cell === 'number' && !Number.isSafeInteger(cell)) return null;
  const compact = (typeof cell === 'number' ? String(cell) : cellText(cell)).replaceAll(/[\s-]/gu, '');
  return /^[A-Za-z0-9]{4,34}$/u.test(compact) && /\d{4}/u.test(compact) ? compact : null;
}

/** A currency printed as a code or as 'Rs': the ISO code, or null. */
export function readCurrencyCode(cell: Cell | undefined): string | null {
  return normalizeCurrencyCode(cellText(cell));
}

export function debitCredit(
  cells: readonly Cell[],
  amount: Extract<TemplateAmount, { style: 'debit_credit' }>,
  currency: Currency,
): Minor | null {
  const side = (column: number): number | null => {
    if (cellText(cells[column]) === '') return 0;
    const read = readMarkedAmount(cells[column], currency);
    return read === null ? null : Math.abs(read.value);
  };
  if (cellText(cells[amount.out]) === '' && cellText(cells[amount.in]) === '') return null;
  const out = side(amount.out);
  const into = side(amount.in);
  return out === null || into === null ? null : into - out;
}

export function typed(
  cells: readonly Cell[],
  amount: Extract<TemplateAmount, { style: 'typed' }>,
  currency: Currency,
): Minor | null {
  const read = readMarkedAmount(cells[amount.column], currency);
  if (read === null) return null;
  const type = cellText(cells[amount.type]).toUpperCase().replace(/\.$/u, '');
  if (type === '') return signedByMarker(read);
  if (amount.outMarkers.includes(type)) return -Math.abs(read.value);
  if (amount.inMarkers.includes(type)) return Math.abs(read.value);
  return null;
}

/** The row's money for the place, by the template's amount style: + in, - out. */
export function signedAmount(
  cells: readonly Cell[],
  amount: TemplateAmount,
  currency: Currency,
): Minor | null {
  switch (amount.style) {
    case 'signed': {
      const read = readMarkedAmount(cells[amount.column], currency);
      if (read === null) return null;
      const value = signedByMarker(read);
      return read.marker === null && amount.negativeMeans === 'in' ? -value : value;
    }
    case 'debit_credit': {
      return debitCredit(cells, amount, currency);
    }
    case 'typed': {
      return typed(cells, amount, currency);
    }
    default: {
      throw new TypeError('unknown amount style');
    }
  }
}

export function balanceOf(
  cells: readonly Cell[],
  template: StatementTemplate,
  currency: Currency,
): Minor | null | 'bad' {
  const { balance } = template.columns;
  if (balance === null || cellText(cells[balance]) === '') return null;
  const read = readMarkedAmount(cells[balance], currency);
  if (read === null) return 'bad';
  if (read.marker !== null) return signedByMarker(read);
  return template.balanceIsOwed ? -read.value : read.value;
}

export function description(cells: readonly Cell[], template: StatementTemplate): string {
  return template.columns.description
    .map((c) => cellText(cells[c]))
    .filter((t) => t !== '')
    .join(' ');
}

/** The sums of the payments since the table began or since the last page total. */
export interface Since {
  out: Minor;
  in: Minor;
  net: Minor;
  count: number;
}

/** What a page total prints: money out and in, or one amount. Null when it doesn't read. */
export function printedSums(
  cells: readonly Cell[],
  template: StatementTemplate,
  currency: Currency,
): Since | null {
  const { amount } = template;
  if (amount.style === 'debit_credit') {
    const side = (column: number): Minor | null => {
      if (cellText(cells[column]) === '') return 0;
      const read = readMarkedAmount(cells[column], currency);
      return read === null ? null : Math.abs(read.value);
    };
    const out = side(amount.out);
    const into = side(amount.in);
    return out === null || into === null ? null : { out, in: into, net: into - out, count: 0 };
  }
  const net = signedAmount(cells, amount, currency);
  return net === null ? null : { out: 0, in: 0, net, count: 0 };
}

function amountColumns(amount: TemplateAmount): number[] {
  if (amount.style === 'debit_credit') return [amount.out, amount.in];
  return [amount.column];
}

/** True when the row prints something in a money column. */
export function hasAmount(cells: readonly Cell[], draft: TemplateDraft): boolean {
  return amountColumns(draft.amount).some((c) => cellText(cells[c]) !== '');
}
