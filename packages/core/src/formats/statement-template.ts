/**
 * The statement template (docs/learned-formats.md §3.2): a layout, never data. The model proposes a
 * `StatementLayoutOutput` from a masked sample; `resolveStatementTemplate` checks it against the
 * sample and the real file and builds the template, or refuses it. Model output is untrusted: any
 * key, index, label or marker that does not fit refuses the whole proposal, never a repair.
 * Pure, never throws.
 */
import { normalizeCurrencyCode } from '../parsers/shared/amount.ts';
import type { CsvDelimiter } from '../parsers/shared/csv.ts';
import type { DateFormat, RowOrder } from './dates.ts';
import type { StatementSample } from './sample.ts';
import type { StatementTable, TableContainer } from './table.ts';
import { locateHeader, normLabel, rowLabels } from './table.ts';

/** Bump when the template's shape changes: code reads only schemas it knows (§3.4). */
export const STATEMENT_TEMPLATE_SCHEMA = 1;

/**
 * The model's answer (strict JSON schema, snake_case as the schema names it). Column numbers count
 * from 0 within the header row; `header_row` counts from 0 within the sample's rows.
 */
export interface StatementLayoutOutput {
  is_statement: boolean;
  header_row: number | null;
  date_column: number | null;
  value_date_column: number | null;
  description_columns: number[];
  amount_style: 'signed' | 'debit_credit' | 'typed' | null;
  /** signed and typed: the amount column. */
  amount_column: number | null;
  /** signed: what a negative amount means. */
  negative_means: 'money_out' | 'money_in' | null;
  /** debit_credit: the money-out (debit) and money-in (credit) columns. */
  money_out_column: number | null;
  money_in_column: number | null;
  /** typed: the column that says DR or CR, and its words for each direction. */
  type_column: number | null;
  money_out_markers: string[];
  money_in_markers: string[];
  balance_column: number | null;
  /** A card statement printing what is owed as a positive balance. */
  balance_is_owed: boolean;
  newest_first: boolean;
  labels: {
    opening: string | null;
    closing: string | null;
    total_out: string | null;
    total_in: string | null;
    account_number: string | null;
    currency: string | null;
    period: string | null;
  };
  end_markers: string[];
  /** A currency code printed as text (a header 'Amount (LKR)'), else null. */
  currency_code: string | null;
}

export type TemplateAmount =
  | { style: 'signed'; column: number; negativeMeans: 'out' | 'in' }
  | { style: 'debit_credit'; out: number; in: number }
  | { style: 'typed'; column: number; type: number; outMarkers: string[]; inMarkers: string[] };

export interface TemplateLabels {
  opening: string | null;
  closing: string | null;
  totalOut: string | null;
  totalIn: string | null;
  accountNumber: string | null;
  currency: string | null;
  period: string | null;
}

export interface StatementTemplate {
  schema: typeof STATEMENT_TEMPLATE_SCHEMA;
  container: TableContainer;
  delimiter: CsvDelimiter | null;
  /**
   * PDF only: the version of the reader that made the cells (`pdf-1`). Column numbers mean
   * something only to that reader, so a template is read only with a table of the same reader.
   */
  reader?: string;
  /** The header row's labels (normalised): a file matches when one of its rows equals this. */
  header: string[];
  columns: { date: number; valueDate: number | null; description: number[]; balance: number | null };
  amount: TemplateAmount;
  balanceIsOwed: boolean;
  order: RowOrder;
  /** Inferred by code from the real file, never by the model. */
  dateFormat: DateFormat;
  valueDateFormat: DateFormat | null;
  labels: TemplateLabels;
  endMarkers: string[];
  /** A printed code, else the label's value, else the account's currency. */
  currency: { kind: 'code'; code: string } | { kind: 'label' } | { kind: 'account' };
}

/** What the template is before code infers the date formats from the real file. */
export type TemplateDraft = Omit<StatementTemplate, 'dateFormat' | 'valueDateFormat'>;

export type ResolveFailure =
  | 'invalid_template' // the answer does not have the schema's shape, or does not fit the sample
  | 'not_a_statement'; // the model says the file is not a statement

export type ResolveResult =
  | { ok: true; draft: TemplateDraft; headerAt: { sheet: number; row: number } }
  | { ok: false; failure: ResolveFailure; detail: string };

const MAX_LABEL = 60;
const MAX_MARKER = 8;
const MAX_MARKERS = 5;
const MAX_END_MARKERS = 5;
const MAX_DESCRIPTION_COLUMNS = 3;
const DIGIT_RUN = /\p{Nd}{4}/u;
const MASK_OR_DIGIT = /[#@\p{N}]/u;
const MARKER = /^\p{L}{1,8}$/u;

const OUTPUT_KEYS = [
  'is_statement',
  'header_row',
  'date_column',
  'value_date_column',
  'description_columns',
  'amount_style',
  'amount_column',
  'negative_means',
  'money_out_column',
  'money_in_column',
  'type_column',
  'money_out_markers',
  'money_in_markers',
  'balance_column',
  'balance_is_owed',
  'newest_first',
  'labels',
  'end_markers',
  'currency_code',
] as const;
const LABEL_KEYS = [
  'opening',
  'closing',
  'total_out',
  'total_in',
  'account_number',
  'currency',
  'period',
] as const;

class RefusalError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'RefusalError';
  }
}

function refuse(detail: string): never {
  throw new RefusalError(detail);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], what: string): void {
  const have = Object.keys(value).toSorted();
  const want = [...keys].toSorted();
  if (have.length !== want.length || have.some((k, i) => k !== want[i])) refuse(`${what} keys`);
}

function intOrNull(value: unknown, what: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) refuse(what);
  return value;
}

function bool(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') refuse(what);
  return value;
}

function strings(value: unknown, what: string, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) refuse(what);
  return value.map((v) => {
    if (typeof v !== 'string') refuse(what);
    return v;
  });
}

function stringOrNull(value: unknown, what: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') refuse(what);
  return value;
}

/** The answer's shape, exactly: every key, no other, each of its type. */
export function readLayoutOutput(value: unknown): StatementLayoutOutput {
  if (!isRecord(value)) refuse('answer');
  exactKeys(value, OUTPUT_KEYS, 'answer');
  const { labels } = value;
  if (!isRecord(labels)) refuse('labels');
  exactKeys(labels, LABEL_KEYS, 'labels');
  const style = value.amount_style;
  if (style !== null && style !== 'signed' && style !== 'debit_credit' && style !== 'typed') refuse('style');
  const negative = value.negative_means;
  if (negative !== null && negative !== 'money_out' && negative !== 'money_in') refuse('negative_means');
  const description = value.description_columns;
  if (!Array.isArray(description) || description.length > MAX_DESCRIPTION_COLUMNS) refuse('description');
  return {
    is_statement: bool(value.is_statement, 'is_statement'),
    header_row: intOrNull(value.header_row, 'header_row'),
    date_column: intOrNull(value.date_column, 'date_column'),
    value_date_column: intOrNull(value.value_date_column, 'value_date_column'),
    description_columns: description.map((c) => {
      const n = intOrNull(c, 'description');
      if (n === null) refuse('description');
      return n;
    }),
    amount_style: style,
    amount_column: intOrNull(value.amount_column, 'amount_column'),
    negative_means: negative,
    money_out_column: intOrNull(value.money_out_column, 'money_out_column'),
    money_in_column: intOrNull(value.money_in_column, 'money_in_column'),
    type_column: intOrNull(value.type_column, 'type_column'),
    money_out_markers: strings(value.money_out_markers, 'money_out_markers', MAX_MARKERS),
    money_in_markers: strings(value.money_in_markers, 'money_in_markers', MAX_MARKERS),
    balance_column: intOrNull(value.balance_column, 'balance_column'),
    balance_is_owed: bool(value.balance_is_owed, 'balance_is_owed'),
    newest_first: bool(value.newest_first, 'newest_first'),
    labels: {
      opening: stringOrNull(labels.opening, 'opening'),
      closing: stringOrNull(labels.closing, 'closing'),
      total_out: stringOrNull(labels.total_out, 'total_out'),
      total_in: stringOrNull(labels.total_in, 'total_in'),
      account_number: stringOrNull(labels.account_number, 'account_number'),
      currency: stringOrNull(labels.currency, 'currency'),
      period: stringOrNull(labels.period, 'period'),
    },
    end_markers: strings(value.end_markers, 'end_markers', MAX_END_MARKERS),
    currency_code: stringOrNull(value.currency_code, 'currency_code'),
  };
}

/** Every normalised cell of the sample, to check that a label is one the file prints. */
function sampleCells(sample: StatementSample): string[] {
  return sample.rows.flatMap((row) => row.map((c) => normLabel(c)).filter((c) => c !== ''));
}

/** Words a value may hold beside its masked digits: a range (as apply.ts PERIOD_SPLIT), a marker. */
const VALUE_WORD = /^(?:to|until|dr|cr|rs\.?)$/iu;
/** What separates the parts of a value: spaces, punctuation, and the dashes of a range. */
const VALUE_SEPARATORS = /[#@\s.,:;/\-–—+()'’]+/gu;
/** An amount with its separators ('#,###.##', '##.##'): never a bare number ('##', '##########'). */
const AMOUNT_SHAPE = /^[-+(]?(?:#{1,3}(?:,#{3})+(?:\.#+)?|#+\.#+)\)?$/u;
/** A date ('##/##/####', '##-@@@-####', '####-##-##'). */
const DATE_SHAPE = /^#{1,4}[/.-](?:#{1,2}|@{3,9})[/.-]#{2,4}$/u;
/** ISO 4217 codes that are also English words: a currency only beside a currency label. */
const WORD_CODES: ReadonlySet<string> = new Set([
  'ALL',
  'BOB',
  'CAD',
  'COP',
  'CUP',
  'GEL',
  'MAD',
  'MOP',
  'PEN',
  'RUB',
  'TOP',
  'TRY',
]);

let isoCodes: ReadonlySet<string> | null = null;

/** Every ISO 4217 code this runtime knows, built the first time learning needs it, never at load. */
function isoCurrencies(): ReadonlySet<string> {
  isoCodes ??= new Set(Intl.supportedValuesOf('currency'));
  return isoCodes;
}

/** A label that names the currency ('Currency', 'Currency:'). */
function isCurrencyLabel(cell: string): boolean {
  return normLabel(cell).startsWith('currency');
}

/**
 * A currency as the reader takes one. Anywhere, an upper-case ISO code that is not also a word
 * ('LKR', 'USD'; never 'REF', 'POS' or 'TOP'); beside a currency label, also 'lkr', 'Rs' and the
 * word-like codes.
 */
function isCurrencyText(text: string, besideCurrencyLabel: boolean): boolean {
  const code = normalizeCurrencyCode(text);
  if (code === null || !isoCurrencies().has(code)) return false;
  return besideCurrencyLabel || (text.trim() === code && !WORD_CODES.has(code));
}

/** A masked value ('#,###.## Dr', 'LKR #,###.##', '##/##/#### – ##/##/####') or a currency. */
function isValueCell(cell: string, besideCurrencyLabel = false): boolean {
  const text = cell.trim();
  if (isCurrencyText(text, besideCurrencyLabel)) return true;
  if (!text.includes('#')) return false;
  const words = text.replaceAll(VALUE_SEPARATORS, ' ').trim();
  return words === '' || words.split(' ').every((w) => VALUE_WORD.test(w) || isCurrencyText(w, false));
}

/** An amount or a date (a range of dates too), with its markers and currency: never a bare number. */
function isShapedValue(value: string): boolean {
  const parts = value
    .trim()
    .split(/\s+/u)
    .filter((p) => !VALUE_WORD.test(p) && !isCurrencyText(p, false) && !/^[-–—]$/u.test(p));
  return parts.length > 0 && parts.every((p) => AMOUNT_SHAPE.test(p) || DATE_SHAPE.test(p));
}

/**
 * A label and its value in one cell. With a colon, the colon ends the label ('Currency: LKR',
 * 'Account Number: ##########'). Without one, only an amount or a date may follow the label: an
 * address ending in a number, or a name before an email address, labels nothing.
 */
function isLabelledValue(cell: string): boolean {
  const colon = cell.search(/[:：]/u);
  if (colon > 0) {
    const name = cell.slice(0, colon);
    const value = cell.slice(colon + 1).trim();
    return /\p{L}/u.test(name) && value !== '' && isValueCell(value, isCurrencyLabel(name));
  }
  const at = cell.search(/[#@]/u);
  return at > 0 && /\p{L}/u.test(cell.slice(0, at)) && isShapedValue(cell.slice(at));
}

function labelCells(cells: readonly string[]): string[] {
  return cells.map((c) => normLabel(c)).filter((c) => c !== '');
}

/** The next row after `i` with any filled cell. */
function nextFilled(rows: readonly (readonly string[])[], i: number): readonly string[] {
  return rows.slice(i + 1).find((row) => row.some((c) => c.trim() !== '')) ?? [];
}

/**
 * A row of labels over a row of their values (the block cells.ts reads): the columns of `row` whose
 * label has a value under it in the next filled row, when two or more do. A single line over a
 * number (a name over a phone number) is no such row.
 */
function labelRowColumns(row: readonly string[], below: readonly string[]): ReadonlySet<number> {
  const over = row.flatMap((cell, c) =>
    cell.trim() !== '' && !isValueCell(cell) && isValueCell(below[c] ?? '', isCurrencyLabel(cell)) ? [c] : [],
  );
  return new Set(over.length >= 2 ? over : []);
}

/** The columns whose cells are values, never text: the date, money, balance and value date. */
function structuralColumns(cols: {
  date: number;
  money: readonly number[];
  balance: number | null;
  valueDate: number | null;
}): ReadonlySet<number> {
  return new Set([cols.date, ...cols.money, cols.balance, cols.valueDate].filter((c) => c !== null));
}

/**
 * The cells a label or end marker may come from (a template stores layout, never data): every
 * header cell, and a cell of a row that is not a payment when it labels a value: one beside it in
 * the row, after its colon (or an amount or date after it) in the same cell, or under it in a row
 * of labels over values. A row with no value (the bank's name, the person's name and address) gives
 * none. Below the header, a cell of any text column (not the date, money, balance or value date)
 * labels only a value beside it ('BALANCE B/F' and its balance), never one in its own text or under
 * it: that is a description carried over, whichever column the answer called the description.
 */
function layoutCells(
  sample: StatementSample,
  at: { header: number; date: number; money: readonly number[]; structural: ReadonlySet<number> },
): string[] {
  return sample.rows.flatMap((row, i) => {
    if (i === at.header) return labelCells(row);
    const payment =
      i > at.header &&
      row[at.date]?.includes('#') === true &&
      at.money.some((c) => row[c]?.includes('#') === true);
    if (payment) return [];
    const currencyRow = row.some((c) => isCurrencyLabel(c));
    const valueInRow = row.some((c) => isValueCell(c, currencyRow));
    const overValues = labelRowColumns(row, nextFilled(sample.rows, i));
    return row.flatMap((cell, c) => {
      if (cell.trim() === '' || isValueCell(cell, currencyRow)) return [];
      const text = i > at.header && !at.structural.has(c);
      const labels = text ? valueInRow : valueInRow || isLabelledValue(cell) || overValues.has(c);
      return labels ? labelCells([cell]) : [];
    });
  });
}

function startsAs(cells: readonly string[], norm: string): boolean {
  return cells.some((c) => c === norm || c.startsWith(`${norm} `) || c.startsWith(`${norm}:`));
}

/**
 * A label the template keeps: words the sample prints at the start of a cell, at most 60
 * characters, no digit or mask (a template stores layout, never data).
 */
function label(
  text: string | null,
  cells: { all: readonly string[]; layout: readonly string[] },
  what: string,
): string | null {
  if (text === null) return null;
  const norm = normLabel(text);
  if (norm === '' || norm.length > MAX_LABEL || MASK_OR_DIGIT.test(norm) || DIGIT_RUN.test(norm)) {
    refuse(`${what} label`);
  }
  if (!startsAs(cells.all, norm)) refuse(`${what} label is not in the sample`);
  if (!startsAs(cells.layout, norm)) refuse(`${what} label is not a heading or summary cell`);
  return norm;
}

function markers(list: readonly string[], what: string): string[] {
  const out = list.map((m) => m.trim().toUpperCase());
  if (out.length === 0 || out.some((m) => !MARKER.test(m) || m.length > MAX_MARKER)) {
    refuse(`${what} markers`);
  }
  return [...new Set(out)];
}

function column(n: number | null, header: readonly string[], what: string): number {
  if (n === null || n >= header.length || header[n] === '') refuse(`${what} column`);
  return n;
}

function optionalColumn(n: number | null, header: readonly string[], what: string): number | null {
  return n === null ? null : column(n, header, what);
}

function amountOf(out: StatementLayoutOutput, header: readonly string[]): TemplateAmount {
  switch (out.amount_style) {
    case 'signed': {
      if (out.negative_means === null) refuse('negative_means');
      return {
        style: 'signed',
        column: column(out.amount_column, header, 'amount'),
        negativeMeans: out.negative_means === 'money_out' ? 'out' : 'in',
      };
    }
    case 'debit_credit': {
      return {
        style: 'debit_credit',
        out: column(out.money_out_column, header, 'money out'),
        in: column(out.money_in_column, header, 'money in'),
      };
    }
    case 'typed': {
      const outMarkers = markers(out.money_out_markers, 'money out');
      const inMarkers = markers(out.money_in_markers, 'money in');
      if (outMarkers.some((m) => inMarkers.includes(m))) refuse('markers overlap');
      return {
        style: 'typed',
        column: column(out.amount_column, header, 'amount'),
        type: column(out.type_column, header, 'type'),
        outMarkers,
        inMarkers,
      };
    }
    case null: {
      return refuse('amount_style');
    }
    default: {
      return refuse('amount_style');
    }
  }
}

function amountColumns(amount: TemplateAmount): number[] {
  if (amount.style === 'debit_credit') return [amount.out, amount.in];
  if (amount.style === 'typed') return [amount.column, amount.type];
  return [amount.column];
}

/** A PDF template's reader version (§3.2); nothing for other containers. */
function readerOf(table: StatementTable): { reader?: string } {
  return table.reader === null ? {} : { reader: table.reader };
}

/** Learning reads from where apply will find the heading again, never from another of its repeats. */
function checkHeadingPosition(
  header: readonly string[],
  at: { sheet: number; row: number },
  table: StatementTable,
): void {
  const found = locateHeader(header, table);
  if (found === null || found.sheet !== at.sheet || found.row !== at.row) {
    refuse('the heading is not the first one inside the heading window');
  }
}

function build(
  out: StatementLayoutOutput,
  sample: StatementSample,
  table: StatementTable,
): { draft: TemplateDraft; headerAt: { sheet: number; row: number } } {
  if (out.header_row === null || out.header_row >= sample.rows.length) refuse('header_row');
  const row = sample.rowIndex[out.header_row];
  const headerCells = row === undefined ? undefined : table.sheets[sample.sheet]?.[row];
  if (row === undefined || headerCells === undefined) refuse('header_row');
  const header = rowLabels(headerCells);
  if (header.filter((h) => h !== '').length < 2) refuse('header has fewer than two labels');
  checkHeadingPosition(header, { sheet: sample.sheet, row }, table);
  if (header.some((h) => h.length > MAX_LABEL * 2 || DIGIT_RUN.test(h))) refuse('header holds data');
  const amount = amountOf(out, header);
  const date = column(out.date_column, header, 'date');
  const valueDate = optionalColumn(out.value_date_column, header, 'value date');
  const balance = optionalColumn(out.balance_column, header, 'balance');
  if (out.description_columns.length === 0) refuse('description');
  const description = out.description_columns.map((c) => column(c, header, 'description'));
  const money = amountColumns(amount);
  const used = [date, ...money, ...(balance === null ? [] : [balance])];
  if (new Set(used).size !== used.length) refuse('one column has two meanings');
  if (description.some((c) => used.includes(c)) || new Set(description).size !== description.length) {
    refuse('description column has another meaning');
  }
  if (valueDate !== null && used.includes(valueDate)) refuse('value date column has another meaning');
  const cells = {
    all: sampleCells(sample),
    layout: layoutCells(sample, {
      header: out.header_row,
      date,
      money,
      structural: structuralColumns({ date, money, balance, valueDate }),
    }),
  };
  const labels: TemplateLabels = {
    opening: label(out.labels.opening, cells, 'opening'),
    closing: label(out.labels.closing, cells, 'closing'),
    totalOut: label(out.labels.total_out, cells, 'total out'),
    totalIn: label(out.labels.total_in, cells, 'total in'),
    accountNumber: label(out.labels.account_number, cells, 'account number'),
    currency: label(out.labels.currency, cells, 'currency'),
    period: label(out.labels.period, cells, 'period'),
  };
  const endMarkers = out.end_markers.map((m) => label(m, cells, 'end marker') ?? refuse('end marker'));
  let currency: StatementTemplate['currency'] = { kind: 'account' };
  if (out.currency_code !== null) {
    const code = out.currency_code.trim().toUpperCase();
    if (!isoCurrencies().has(code)) refuse('currency_code');
    currency = { kind: 'code', code };
  } else if (labels.currency !== null) {
    currency = { kind: 'label' };
  }
  return {
    headerAt: { sheet: sample.sheet, row },
    draft: {
      schema: STATEMENT_TEMPLATE_SCHEMA,
      container: table.container,
      delimiter: table.delimiter,
      ...readerOf(table),
      header,
      columns: { date, valueDate, description, balance },
      amount,
      balanceIsOwed: out.balance_is_owed,
      order: out.newest_first ? 'newest_first' : 'oldest_first',
      labels,
      endMarkers,
      currency,
    },
  };
}

/**
 * The template a proposal describes, checked against the sample it was learned from and the real
 * file: indexes inside the header row, one meaning per column, labels the file prints, markers that
 * are words. The date formats are inferred later from the real file (apply.ts).
 */
export function resolveStatementTemplate(
  answer: unknown,
  sample: StatementSample,
  table: StatementTable,
): ResolveResult {
  try {
    const out = readLayoutOutput(answer);
    if (!out.is_statement) return { ok: false, failure: 'not_a_statement', detail: 'not a statement' };
    return { ok: true, ...build(out, sample, table) };
  } catch (error) {
    if (error instanceof RefusalError) {
      return { ok: false, failure: 'invalid_template', detail: error.message };
    }
    return { ok: false, failure: 'invalid_template', detail: 'unexpected' };
  }
}
