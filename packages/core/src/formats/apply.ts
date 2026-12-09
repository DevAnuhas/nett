// oxlint-disable import/max-dependencies -- apply ties cells, dates, orientation and the page-break checks together
/**
 * Apply: a saved template reads a statement file, deterministically, with no model
 * (docs/learned-formats.md §1, §3.2). The output is a `ParsedStatement` exactly as a plug-in returns
 * one, plus the facts validation needs (validate.ts): how many rows of the file carry an amount, and
 * what the file prints for its opening, closing, totals and period. Pure, never throws.
 */
import type { Currency, Minor, ParsedStatement, StatementRow } from '../types.ts';
import { cellText } from '../parsers/shared/sheet.ts';
import { derivedClosing, derivedOpening, periodOf } from '../parsers/shared/statement.ts';
import {
  balanceOf,
  description,
  hasAmount,
  printedSums,
  readAccountNumber,
  readCurrencyCode,
  readMarkedAmount,
  signedAmount,
  signedByMarker,
  startsWithLabel,
  valueForLabel,
} from './cells.ts';
import type { BalanceLine } from './breaks.ts';
import type { Since } from './cells.ts';
import { checkSkips, linesOf, startsWithTotal } from './breaks.ts';
import { failure } from './checks.ts';
import type { FormatFailure } from './checks.ts';
import { inferDateFormat, onlyFormatReading, PERIOD_SPLIT, readDate, readPeriod } from './dates.ts';
import { cardDirectionQuestion, decideOrientation } from './orientation.ts';
import type { PrintedBalance, PrintedBalances, StatementAccountKind } from './orientation.ts';
import type { DateFormat, DateOrder } from './dates.ts';
import type { StatementTemplate, TemplateDraft } from './statement-template.ts';
import type { Cell, StatementTable } from './table.ts';
import { isBlankRow, locateHeader, rowLabels } from './table.ts';

export { HEADER_SEARCH_ROWS, locateHeader } from './table.ts';

const HAS_DIGIT = /\p{Nd}/u;

export interface ApplyFacts {
  /** Rows of the table that carry an amount: the file's own count. */
  amountRows: number;
  /** Rows read as printed opening or closing lines inside the table. */
  summaryRows: number;
  printed: {
    opening: Minor | null;
    closing: Minor | null;
    totalOut: Minor | null;
    totalIn: Minor | null;
    period: { start: string; end: string } | null;
  };
  /** For each statement row, in the statement's order, its row number in the file (1-based). */
  lines: number[];
}

export type ApplyResult =
  | { ok: true; statement: ParsedStatement; facts: ApplyFacts }
  | { ok: false; reason: 'no_match' }
  | { ok: false; reason: 'failed'; failure: FormatFailure };

export interface ApplyOptions {
  /** The institution of the template's account (statement_imports.bank_code). */
  bankCode: string;
  /** Used when the template's currency is the account's. */
  accountCurrency: Currency;
}

interface TableRow {
  /** 1-based row in its sheet. */
  line: number;
  cells: readonly Cell[];
}

interface Region {
  sheet: number;
  /** Rows above the header (labels live there), and rows after the table's end. */
  around: (readonly Cell[])[];
  rows: TableRow[];
  /** Rows after the table's end, with their lines: none may be a payment. */
  after: TableRow[];
}

class FormatFailedError extends Error {
  readonly failure: FormatFailure;
  constructor(f: FormatFailure) {
    super(f.message);
    this.name = 'FormatFailedError';
    this.failure = f;
  }
}

function fail(f: FormatFailure): never {
  throw new FormatFailedError(f);
}

function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** A row that ends the table: it starts with an end marker and has no date in the date column. */
function isEnd(cells: readonly Cell[], draft: TemplateDraft): boolean {
  const first = cells.find((c) => cellText(c) !== '');
  const date = cells[draft.columns.date];
  const dated = typeof date === 'number' || HAS_DIGIT.test(cellText(date));
  return !dated && draft.endMarkers.some((m) => startsWithLabel(first, m));
}

/** A row with an amount and something in its date column: what a payment after an end marker looks like. */
function looksDatedPayment(cells: readonly Cell[], draft: TemplateDraft): boolean {
  const date = cells[draft.columns.date];
  return (typeof date === 'number' || HAS_DIGIT.test(cellText(date))) && hasAmount(cells, draft);
}

/**
 * The table's rows: from the header to the first end marker no dated payment follows. An end
 * marker with payments after it ('Total for page 1') stays inside, a page total to check (§4).
 */
function regionOf(draft: TemplateDraft, table: StatementTable, at: { sheet: number; row: number }): Region {
  const all = table.sheets[at.sheet] ?? [];
  const after = all.slice(at.row + 1);
  const end = after.findIndex(
    (cells, i) => isEnd(cells, draft) && !after.slice(i + 1).some((later) => looksDatedPayment(later, draft)),
  );
  const body = end === -1 ? after : after.slice(0, end);
  return {
    sheet: at.sheet,
    around: [...all.slice(0, at.row), ...(end === -1 ? [] : after.slice(end))],
    rows: body.flatMap((cells, i) =>
      isBlankRow(cells) || sameLabels(rowLabels(cells), draft.header)
        ? []
        : [{ line: at.row + 2 + i, cells }],
    ),
    after: end === -1 ? [] : after.slice(end).map((cells, i) => ({ line: at.row + 2 + end + i, cells })),
  };
}

/**
 * A 'Total for page 1' mid-file must not cut the payments after it off: a row after the end that
 * reads as a dated amount is held, never dropped.
 */
function checkAfterEnd(region: Region, template: StatementTemplate, date1904: boolean): void {
  for (const row of region.after) {
    const dated = readDate(row.cells[template.columns.date], template.dateFormat, date1904) !== null;
    if (dated && hasAmount(row.cells, template)) unread(row, 'is a payment after the end of the table');
  }
}

function isSummary(cells: readonly Cell[], label: string | null): boolean {
  return label !== null && cells.some((c) => startsWithLabel(c, label));
}

function isSummaryRow(cells: readonly Cell[], draft: TemplateDraft): boolean {
  return isSummary(cells, draft.labels.opening) || isSummary(cells, draft.labels.closing);
}

/** The two dates of a printed period ('01/11/2026 to 30/11/2026'), as text; none when not printed. */
function periodParts(draft: TemplateDraft, region: Region): string[] {
  const label = draft.labels.period;
  if (label === null) return [];
  const parts = valueForLabel(region.around, label, (c) => {
    const split = cellText(c).split(PERIOD_SPLIT);
    return split.length === 2 ? split : null;
  });
  return parts ?? [];
}

/**
 * The transaction date format: the one that reads every dated row in the template's order. A tie
 * (every day 12 or less) is broken by the other dates the file prints, its value dates and period.
 */
/** The formats that read a date day first, and those that read it month first. */
const DATE_ORDERS: Readonly<Record<DateOrder, readonly DateFormat[]>> = {
  day_first: ['dmy', 'dmy_short', 'd_mon_y'],
  month_first: ['mdy', 'mdy_short', 'mon_d_y'],
};

function dateFormatOf(
  draft: TemplateDraft,
  region: Region,
  cells: { dates: Cell[]; values: Cell[]; dateOrder: DateOrder | null },
  date1904: boolean,
): DateFormat {
  const dates = inferDateFormat(cells.dates, { order: draft.order, date1904 });
  if (dates.ok) return dates.format;
  if (dates.reason === 'ambiguous') {
    const others = [...cells.values, ...periodParts(draft, region)];
    const tie = onlyFormatReading(dates.candidates, others, date1904);
    if (tie !== null) return tie;
    // The person said which: still only a format that read every date, in order (code checks it).
    const order = cells.dateOrder;
    if (order !== null) {
      const [chosen, ...more] = dates.candidates.filter((f) => DATE_ORDERS[order].includes(f));
      if (chosen !== undefined && more.length === 0) return chosen;
    }
    return fail(
      failure('ambiguous_dates', 'The dates in this file can be read two ways (day first or month first).'),
    );
  }
  if (dates.reason === 'no_dates') return fail(failure('no_rows', 'Nett found no payments in this file.'));
  if (dates.reason === 'order') {
    return fail(
      failure('date_order', 'The dates in this file are not in order, so Nett can’t tell how to read them.'),
    );
  }
  return fail(failure('bad_date', 'Some dates in this file don’t read as dates.'));
}

/**
 * Value dates read like the dates when they can. Otherwise they get their own format: they may run
 * out of order (back-dated entries), so either order is accepted, but one format must read them all.
 */
function valueFormatOf(
  values: readonly Cell[],
  dateFormat: DateFormat,
  date1904: boolean,
): DateFormat | null {
  if (values.length === 0) return null;
  if (values.every((c) => readDate(c, dateFormat, date1904) !== null)) return dateFormat;
  const forward = inferDateFormat(values, { order: 'oldest_first', date1904 });
  if (forward.ok) return forward.format;
  const backward = inferDateFormat(values, { order: 'newest_first', date1904 });
  if (backward.ok) return backward.format;
  return fail(failure('bad_date', 'Some value dates in this file don’t read as dates.'));
}

/** The date formats, inferred from the rows that carry an amount: each of them must be dated. */
function inferFormats(
  draft: TemplateDraft,
  region: Region,
  read: { date1904: boolean; dateOrder: DateOrder | null; pageTotals: ReadonlySet<number> },
): { dateFormat: DateFormat; valueDateFormat: DateFormat | null } {
  const { date1904 } = read;
  // A page total (nothing like a date, and a total's label or the PDF reader's mark) can't tell
  // the format; any other row is read, and a date column without dates fails here.
  const pageTotalLike = (r: TableRow) =>
    !looksDatedPayment(r.cells, draft) && (read.pageTotals.has(r.line) || startsWithTotal(r.cells, draft));
  const moving = region.rows.filter(
    (r) => hasAmount(r.cells, draft) && !isSummaryRow(r.cells, draft) && !pageTotalLike(r),
  );
  const { valueDate } = draft.columns;
  const values =
    valueDate === null ? [] : moving.map((r) => r.cells[valueDate] ?? null).filter((c) => cellText(c) !== '');
  const dates = moving.map((r) => r.cells[draft.columns.date] ?? null);
  const dateFormat = dateFormatOf(draft, region, { dates, values, dateOrder: read.dateOrder }, date1904);
  return { dateFormat, valueDateFormat: valueFormatOf(values, dateFormat, date1904) };
}

/** The currency the amounts are in: the template's code, the label's value, or the account's. */
function currencyOf(
  template: Pick<TemplateDraft, 'currency' | 'labels'>,
  around: readonly (readonly Cell[])[],
  account: Currency,
): Currency {
  if (template.currency.kind === 'code') return template.currency.code;
  if (template.currency.kind === 'account') return account;
  const label = template.labels.currency;
  const code = label === null ? null : valueForLabel(around, label, readCurrencyCode);
  if (code === null) fail(failure('currency', 'Nett couldn’t find which currency this statement is in.'));
  return code;
}

function rowText(cells: readonly Cell[]): string {
  return cells
    .map((c) => cellText(c))
    .filter((t) => t !== '')
    .join(' | ')
    .slice(0, 160);
}

function unread(row: TableRow, why: string): never {
  return fail(
    failure('unread_row', `Row ${row.line} of the file ${why}: ${rowText(row.cells)}`, { line: row.line }),
  );
}

interface ReadRows {
  rows: StatementRow[];
  lines: number[];
  amountRows: number;
  summaryRows: number;
  openingRow: Minor | null;
  closingRow: Minor | null;
  balanceLines: BalanceLine[];
  /** Lines skipped (balance lines, page totals, summary lines), each by payments read before it. */
  skippedBefore: number[];
}

interface ReadContext {
  currency: Currency;
  date1904: boolean;
  /** PDF only: 1-based lines the reader couldn't cut cleanly, and lines it marked page totals. */
  unclear: ReadonlySet<number>;
  pageTotals: ReadonlySet<number>;
}

/**
 * The printed value of an opening or closing line inside the table: its balance, else its amount,
 * else the value printed next to the label ('Closing Balance:,8,250.00' under the date column).
 */
function summaryValue(
  row: TableRow,
  label: string,
  ctx: { template: StatementTemplate; currency: Currency },
): Minor {
  const { template, currency } = ctx;
  const balance = balanceOf(row.cells, template, currency);
  if (typeof balance === 'number') return balance;
  const amount = signedAmount(row.cells, template.amount, currency);
  if (amount !== null) return amount;
  const printed = valueForLabel([row.cells], label, (c) => readMarkedAmount(c, currency));
  if (printed !== null) {
    const value = signedByMarker(printed);
    return printed.marker === null && template.balanceIsOwed ? -value : value;
  }
  return unread(row, 'names an opening or closing balance Nett can’t read');
}

/** The opening or closing label a row prints, if any. */
function summaryLabel(cells: readonly Cell[], labels: StatementTemplate['labels']): string | null {
  if (labels.opening !== null && isSummary(cells, labels.opening)) return labels.opening;
  if (labels.closing !== null && isSummary(cells, labels.closing)) return labels.closing;
  return null;
}

function valueDateOf(row: TableRow, template: StatementTemplate, date1904: boolean): string | null {
  const { valueDate } = template.columns;
  if (valueDate === null || cellText(row.cells[valueDate]) === '') return null;
  const read =
    template.valueDateFormat === null
      ? null
      : readDate(row.cells[valueDate], template.valueDateFormat, date1904);
  return read ?? unread(row, 'has a value date Nett can’t read');
}

/** A row that carries an amount: it must have a date, an amount and (if any) a balance that read. */
function transaction(
  row: TableRow,
  template: StatementTemplate,
  ctx: { currency: Currency; date1904: boolean },
): StatementRow {
  const txnDate = readDate(row.cells[template.columns.date], template.dateFormat, ctx.date1904);
  if (txnDate === null) return unread(row, 'has an amount but no date Nett can read');
  const amount = signedAmount(row.cells, template.amount, ctx.currency);
  if (amount === null) return unread(row, 'has an amount Nett can’t read');
  const balance = balanceOf(row.cells, template, ctx.currency);
  if (balance === 'bad') return unread(row, 'has a balance Nett can’t read');
  return {
    seq: 0,
    txnDate,
    valueDate: valueDateOf(row, template, ctx.date1904),
    description: description(row.cells, template),
    amount: amount === 0 ? 0 : amount,
    balance,
  };
}

/**
 * A row with no amount: words only continue the description of the row above; an empty row is
 * nothing; anything else (a date or a balance without an amount) is held, never skipped.
 */
/**
 * A row with no amount: words only continue the description of the row above; an empty row is
 * nothing; a balance is a balance line, checked later against the running balance (§4); anything
 * else (a date without an amount) is held, never skipped.
 */
function quietRow(row: TableRow, template: StatementTemplate, ctx: ReadContext, out: ReadRows): void {
  const balance = balanceOf(row.cells, template, ctx.currency);
  if (balance === 'bad') unread(row, 'has a balance Nett can’t read');
  if (balance !== null) {
    out.balanceLines.push({ line: row.line, balance, before: out.rows.length });
    out.skippedBefore.push(out.rows.length);
    return;
  }
  const dated = readDate(row.cells[template.columns.date], template.dateFormat, ctx.date1904) !== null;
  const text = description(row.cells, template);
  const last = out.rows.at(-1);
  if (dated || (text !== '' && last === undefined)) unread(row, 'has no amount Nett can read');
  if (text !== '' && last !== undefined) last.description = `${last.description} ${text}`.trim();
}

/**
 * A page total (§4): no date, a total's label or an end marker (or a line the PDF reader marked),
 * and exactly the sums of two or more payments since the last, or of one when it prints the
 * running balance (checked with the balance lines). True when it was one, and skipped.
 */
function pageTotal(
  row: TableRow,
  template: StatementTemplate,
  ctx: ReadContext,
  at: { out: ReadRows; since: Since; rest: readonly TableRow[] },
): boolean {
  if (readDate(row.cells[template.columns.date], template.dateFormat, ctx.date1904) !== null) return false;
  if (!ctx.pageTotals.has(row.line) && !startsWithTotal(row.cells, template)) return false;
  const { out, since } = at;
  const sums = printedSums(row.cells, template, ctx.currency);
  const balance = balanceOf(row.cells, template, ctx.currency);
  if (sums === null || balance === 'bad') return false;
  const matches =
    template.amount.style === 'debit_credit'
      ? sums.out === since.out && sums.in === since.in
      : sums.net === since.net;
  const enough = since.count >= 2 || (since.count === 1 && balance !== null);
  if (!matches || !enough) {
    // An end marker that isn't a page total ends the table: what follows it is held, as before.
    const next = isEnd(row.cells, template)
      ? at.rest.find((r) => looksDatedPayment(r.cells, template))
      : undefined;
    if (next !== undefined) unread(next, 'is a payment after the end of the table');
    unread(row, 'is a total that doesn’t add up to the payments above it');
  }
  if (balance !== null) out.balanceLines.push({ line: row.line, balance, before: out.rows.length });
  out.skippedBefore.push(out.rows.length);
  Object.assign(since, { out: 0, in: 0, net: 0, count: 0 });
  return true;
}

/** An opening line after the first payment, or a closing line with payments after it: a balance line. */
function summaryRow(
  row: TableRow,
  label: string,
  at: { template: StatementTemplate; ctx: ReadContext; out: ReadRows },
): number | null {
  const { template, ctx, out } = at;
  const value = summaryValue(row, label, { template, currency: ctx.currency });
  if (label === template.labels.opening && out.rows.length === 0) {
    out.openingRow ??= value;
    return null;
  }
  if (label === template.labels.opening) {
    out.balanceLines.push({ line: row.line, balance: value, before: out.rows.length });
    out.skippedBefore.push(out.rows.length);
    return null;
  }
  return value;
}

function readRows(region: Region, template: StatementTemplate, ctx: ReadContext): ReadRows {
  const out: ReadRows = {
    rows: [],
    lines: [],
    amountRows: 0,
    summaryRows: 0,
    openingRow: null,
    closingRow: null,
    balanceLines: [],
    skippedBefore: [],
  };
  const since: Since = { out: 0, in: 0, net: 0, count: 0 };
  let closing: BalanceLine | null = null;
  for (const [i, row] of region.rows.entries()) {
    if (ctx.unclear.has(row.line)) unread(row, 'has text across two columns');
    const moves = hasAmount(row.cells, template);
    if (moves) out.amountRows += 1;
    const label = summaryLabel(row.cells, template.labels);
    if (label !== null) {
      if (moves) out.summaryRows += 1;
      const value = summaryRow(row, label, { template, ctx, out });
      if (value !== null) {
        // A closing line is the closing only when no payment follows it.
        if (closing !== null) out.balanceLines.push(closing);
        closing = { line: row.line, balance: value, before: out.rows.length };
      }
      continue;
    }
    if (moves && pageTotal(row, template, ctx, { out, since, rest: region.rows.slice(i + 1) })) {
      out.amountRows -= 1;
      continue;
    }
    if (moves) {
      if (closing !== null) {
        out.balanceLines.push(closing);
        out.skippedBefore.push(closing.before);
        closing = null;
      }
      const read = transaction(row, template, ctx);
      out.rows.push(read);
      out.lines.push(row.line);
      since.out += read.amount < 0 ? -read.amount : 0;
      since.in += read.amount > 0 ? read.amount : 0;
      since.net += read.amount;
      since.count += 1;
    } else {
      quietRow(row, template, ctx, out);
    }
  }
  out.closingRow = closing?.balance ?? null;
  return out;
}

interface Printed {
  opening: Minor | null;
  closing: Minor | null;
  totalOut: Minor | null;
  totalIn: Minor | null;
  account: string | null;
  period: { start: string; end: string } | null;
}

function printedAround(
  template: StatementTemplate,
  region: Region,
  ctx: { currency: Currency; date1904: boolean },
): Printed {
  const { labels } = template;
  const marked = (label: string | null) =>
    label === null ? null : valueForLabel(region.around, label, (c) => readMarkedAmount(c, ctx.currency));
  const amount = (label: string | null): Minor | null => {
    const read = marked(label);
    return read === null ? null : signedByMarker(read);
  };
  // As the balance column: a DR or CR decides the sign; an unmarked balance follows the template.
  const balance = (label: string | null): Minor | null => {
    const read = marked(label);
    if (read === null) return null;
    if (read.marker !== null) return signedByMarker(read);
    return template.balanceIsOwed ? -read.value : read.value;
  };
  const period =
    labels.period === null
      ? null
      : valueForLabel(region.around, labels.period, (c) => readPeriod(c, template.dateFormat, ctx.date1904));
  if (labels.period !== null && period === null && region.around.some((r) => isSummary(r, labels.period))) {
    fail(failure('bad_date', 'The statement period this file prints doesn’t read as two dates.'));
  }
  const total = (label: string | null): Minor | null => {
    const value = amount(label);
    return value === null ? null : Math.abs(value);
  };
  return {
    opening: balance(labels.opening),
    closing: balance(labels.closing),
    totalOut: total(labels.totalOut),
    totalIn: total(labels.totalIn),
    account:
      labels.accountNumber === null
        ? null
        : valueForLabel(region.around, labels.accountNumber, readAccountNumber),
    period,
  };
}

function assemble(
  template: StatementTemplate,
  read: ReadRows,
  printed: Printed,
  opts: ApplyOptions & { currency: Currency },
): { statement: ParsedStatement; facts: ApplyFacts } {
  const ordered = template.order === 'newest_first';
  const rows = ordered ? read.rows.toReversed() : read.rows;
  for (const [i, row] of rows.entries()) row.seq = i;
  const lines = ordered ? read.lines.toReversed() : read.lines;
  const opening = printed.opening ?? read.openingRow ?? derivedOpening(rows);
  const closing = printed.closing ?? read.closingRow ?? derivedClosing(rows);
  if (opening === null || closing === null) {
    fail(failure('unverifiable', 'This file prints no balances, so Nett can’t check that its rows add up.'));
  }
  const derived = periodOf(rows);
  return {
    statement: {
      bankCode: opts.bankCode,
      format: `learned-${template.container}-v${template.schema}`,
      account: { kind: 'account_number', value: printed.account ?? '' },
      currency: opts.currency,
      periodStart: printed.period?.start ?? derived.periodStart,
      periodEnd: printed.period?.end ?? derived.periodEnd,
      opening,
      closing,
      openingDerived: printed.opening === null && read.openingRow === null,
      closingDerived: printed.closing === null && read.closingRow === null,
      rows,
    },
    facts: {
      amountRows: read.amountRows,
      summaryRows: read.summaryRows,
      printed: {
        opening: printed.opening ?? read.openingRow,
        closing: printed.closing ?? read.closingRow,
        totalOut: printed.totalOut,
        totalIn: printed.totalIn,
        period: printed.period,
      },
      lines,
    },
  };
}

function run(
  template: StatementTemplate,
  table: StatementTable,
  at: { sheet: number; row: number },
  opts: ApplyOptions,
): ApplyResult {
  const region = regionOf(template, table, at);
  const currency = currencyOf(template, region.around, opts.accountCurrency);
  const ctx: ReadContext = {
    currency,
    date1904: table.date1904,
    unclear: linesOf(table.pdf?.unclearRows),
    pageTotals: linesOf(table.pdf?.pageTotalRows),
  };
  checkAfterEnd(region, template, table.date1904);
  const read = readRows(region, template, ctx);
  if (read.rows.length === 0) {
    return {
      ok: false,
      reason: 'failed',
      failure: failure('no_rows', 'Nett found no payments in this file.'),
    };
  }
  const printed = printedAround(template, region, ctx);
  const assembled = assemble(template, read, printed, { ...opts, currency });
  const skipped = checkSkips({ order: template.order, read, statement: assembled.statement, table });
  if (skipped !== null) fail(skipped);
  return { ok: true, ...assembled };
}

function guarded(body: () => ApplyResult): ApplyResult {
  try {
    return body();
  } catch (error) {
    if (error instanceof FormatFailedError) return { ok: false, reason: 'failed', failure: error.failure };
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: 'failed',
      failure: failure('unread_row', `Nett couldn’t read this file (${detail.slice(0, 80)}).`),
    };
  }
}

/** Reads a file with a saved template. `no_match` when no row of the file is the template's header. */
export function applyStatementTemplate(
  template: StatementTemplate,
  table: StatementTable,
  opts: ApplyOptions,
): ApplyResult {
  // A layout is its file type and separator too: an XLSX template never reads the bank's CSV, and
  // a PDF template only a table made by the same reader.
  if (
    template.container !== table.container ||
    template.delimiter !== table.delimiter ||
    (template.reader ?? null) !== table.reader
  ) {
    return { ok: false, reason: 'no_match' };
  }
  const at = locateHeader(template.header, table);
  if (at === null) return { ok: false, reason: 'no_match' };
  return guarded(() => run(template, table, at, opts));
}

/**
 * Completes a draft (a resolved proposal) on the file it was learned from: infers the date formats
 * from the real cells, then applies it. The template comes back with the result so it can be saved.
 */
export function completeAndApply(
  draft: TemplateDraft,
  table: StatementTable,
  at: { sheet: number; row: number },
  opts: ApplyOptions & { accountKind: StatementAccountKind; dateOrder?: DateOrder; cardOwed?: boolean },
): { template: StatementTemplate | null; result: ApplyResult } {
  let template: StatementTemplate | null = null;
  const result = guarded(() => {
    const region = regionOf(draft, table, at);
    const formats = inferFormats(draft, region, {
      date1904: table.date1904,
      dateOrder: opts.dateOrder ?? null,
      pageTotals: linesOf(table.pdf?.pageTotalRows),
    });
    const currency = currencyOf(draft, region.around, opts.accountCurrency);
    const decided = decideOrientation(
      opts.accountKind,
      printedBalances(draft, region, currency),
      opts.cardOwed,
    );
    if (decided.kind === 'ask') {
      fail(failure('card_direction', cardDirectionQuestion(decided.asked, currency)));
    }
    const owed = decided.kind === 'decided' ? decided.owed : false;
    if (decided.kind === 'decided' && decided.by === 'code' && owed !== draft.balanceIsOwed) {
      fail(
        failure(
          'orientation',
          'The layout Nett learned reads this file’s balances the wrong way round, so nothing was imported.',
        ),
      );
    }
    template = { ...draft, ...formats, balanceIsOwed: owed };
    return run(template, table, at, opts);
  });
  return { template, result };
}

/**
 * Every balance the file prints, as printed (the balance column, then the opening and closing
 * labels), and the latest: the printed closing, else the running balance of the latest row.
 */
function printedBalances(draft: TemplateDraft, region: Region, currency: Currency): PrintedBalances {
  const asPrinted = (cell: Cell | undefined): PrintedBalance | null => {
    if (cellText(cell) === '' && typeof cell !== 'number') return null;
    const read = readMarkedAmount(cell, currency);
    return read === null ? null : { value: read.value, marked: read.marker !== null };
  };
  const labelled = (label: string | null): PrintedBalance | null =>
    label === null ? null : valueForLabel(region.around, label, asPrinted);
  const { balance } = draft.columns;
  const running = balance === null ? [] : region.rows.map((row) => asPrinted(row.cells[balance]));
  const inFileOrder = running.filter((b) => b !== null);
  const byDate = draft.order === 'newest_first' ? inFileOrder.toReversed() : inFileOrder;
  const [opening, closing] = [labelled(draft.labels.opening), labelled(draft.labels.closing)];
  return {
    all: [...inFileOrder, ...(opening === null ? [] : [opening]), ...(closing === null ? [] : [closing])],
    latest: closing ?? byDate.at(-1) ?? null,
  };
}
