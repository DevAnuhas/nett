/**
 * ComBank statement export (CSV, one file per month). Layout in docs/bank-formats.md:
 *
 *   Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance
 *   "8000000001","LKR","12,000.00","80,000.00","50,000.00","42,000.00"
 *   "Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
 *   "03 Aug 2026","30 Jul 2026","PURCHASE   SAMPLE SUPERMARKET","500.00","0.00","10,500.00"
 *
 * The file has no statement period: it is taken from the first and last transaction dates, which
 * never claims more verified history than the file contains.
 */
import type { Currency, Minor, ParsedStatement, StatementParseResult, StatementRow } from '../../../types.ts';
import { isCurrency } from '../../../money.ts';
import { tryParseAmount } from '../../shared/amount.ts';
import { parseCsv } from '../../shared/csv.ts';
import { parseStatementDate } from '../../shared/dates.ts';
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

export const COMBANK_CSV_FORMAT = 'combank-csv-v1';
const SNIFF_BYTES = 16_384;
const TABLE_COLUMNS = ['transaction date', 'description', 'payments', 'receipts', 'balance'];

interface AccountHeader {
  accountNumber: string;
  currency: Currency;
  opening: Minor | null;
  closing: Minor | null;
}

function lower(cells: readonly string[]): string[] {
  return cells.map((c) => collapseSpaces(c).toLowerCase());
}

function isBlank(cells: readonly string[]): boolean {
  return cells.every((c) => c.trim() === '');
}

function isTableHeader(cells: readonly string[]): boolean {
  const names = lower(cells);
  return TABLE_COLUMNS.every((c) => names.includes(c));
}

/** Content check: the transaction table header is present (any file name, any extension). */
export function sniffComBankStatement(_fileName: string, bytes: Uint8Array): boolean {
  try {
    if (bytes.length === 0 || bytes.length > MAX_STATEMENT_BYTES || isZip(bytes)) return false;
    const head = decodeText(bytes.subarray(0, SNIFF_BYTES));
    return parseCsv(head).some((record) => isTableHeader(record));
  } catch {
    return false;
  }
}

function readAccountHeader(records: readonly string[][]): AccountHeader | StatementParseResult {
  const at = records.findIndex((r) => {
    const names = lower(r);
    return names.includes('account number') && names.includes('currency');
  });
  if (at === -1) return fail('no_account_header', 'no "Account Number,Currency,..." block above the table');
  const values = records.slice(at + 1).find((r) => !isBlank(r));
  if (!values) return fail('no_account_header', 'account header has no values row');
  const names = lower(records[at] ?? []);
  const cell = (name: string): string => (values[names.indexOf(name)] ?? '').trim();

  const accountNumber = cell('account number').replaceAll(/\s/gu, '');
  const currency = cell('currency').toUpperCase();
  if (!/^\d{4,20}$/u.test(accountNumber)) return fail('bad_header', `account number "${accountNumber}"`);
  if (!isCurrency(currency)) return fail('bad_header', `currency "${currency}"`);
  const money = (name: string): Minor | null | 'bad' => {
    const text = cell(name);
    if (text === '') return null;
    return tryParseAmount(text, currency) ?? 'bad';
  };
  const opening = money('opening balance');
  const closing = money('closing balance');
  if (opening === 'bad' || closing === 'bad') {
    return fail('bad_header', 'opening or closing balance is not an amount');
  }
  return { accountNumber, currency, opening, closing };
}

function readRows(
  records: readonly string[][],
  columns: readonly string[],
  currency: Currency,
): StatementRow[] | StatementParseResult {
  const col = (name: string): number => columns.indexOf(name);
  const [iDate, iValue, iDesc, iPay, iRec, iBal] = [
    col('transaction date'),
    col('effective date'),
    col('description'),
    col('payments'),
    col('receipts'),
    col('balance'),
  ];
  const rows: StatementRow[] = [];
  for (const [index, record] of records.entries()) {
    if (isBlank(record)) continue;
    const get = (i: number): string => (i < 0 ? '' : (record[i] ?? '').trim());
    const amountOf = (i: number): Minor | null => (get(i) === '' ? 0 : tryParseAmount(get(i), currency));
    const txnDate = parseStatementDate(get(iDate));
    const valueDate = get(iValue) === '' ? null : parseStatementDate(get(iValue));
    const payments = amountOf(iPay);
    const receipts = amountOf(iRec);
    const balance = get(iBal) === '' ? null : tryParseAmount(get(iBal), currency);
    const valueDateBad = get(iValue) !== '' && valueDate === null;
    const balanceBad = get(iBal) !== '' && balance === null;
    if (txnDate === null || valueDateBad || payments === null || receipts === null || balanceBad) {
      return fail('bad_row', `table row ${index + 1}: ${record.join(' | ')}`);
    }
    rows.push({
      seq: rows.length,
      txnDate,
      valueDate,
      description: collapseSpaces(get(iDesc)),
      amount: receipts - payments,
      balance,
    });
  }
  return rows;
}

function parse(bytes: Uint8Array): StatementParseResult {
  if (bytes.length > MAX_STATEMENT_BYTES) return fail('too_large', `${bytes.length} bytes`);
  if (isZip(bytes)) return fail('not_combank_csv', 'file is a ZIP container (XLSX?), not a CSV');
  const records = parseCsv(decodeText(bytes));
  const tableAt = records.findIndex((r) => isTableHeader(r));
  if (tableAt === -1) return fail('not_combank_csv', 'no "Transaction Date,...,Balance" header row');
  const header = readAccountHeader(records.slice(0, tableAt));
  if ('ok' in header) return header;
  const rows = readRows(records.slice(tableAt + 1), lower(records[tableAt] ?? []), header.currency);
  if (!Array.isArray(rows)) return rows;
  if (rows.length === 0) return fail('no_rows', 'the statement has no transactions');
  const opening = header.opening ?? derivedOpening(rows);
  const closing = header.closing ?? derivedClosing(rows);
  if (opening === null || closing === null) {
    return fail('no_balances', 'no opening/closing and no printed balances');
  }
  const statement: ParsedStatement = {
    bankCode: 'combank',
    format: COMBANK_CSV_FORMAT,
    account: { kind: 'account_number', value: header.accountNumber },
    currency: header.currency,
    ...periodOf(rows),
    opening,
    closing,
    openingDerived: header.opening === null,
    closingDerived: header.closing === null,
    rows,
  };
  return { ok: true, statement };
}

/** Parses a ComBank statement CSV from bytes. Never throws. */
export function parseComBankStatement(_fileName: string, bytes: Uint8Array): StatementParseResult {
  try {
    return parse(bytes);
  } catch (error) {
    return fail('unreadable', errorDetail(error));
  }
}
