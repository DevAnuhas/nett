/**
 * Writes synthetic ComBank statement CSVs in the exact export layout (docs/bank-formats.md):
 * account header block, blank lines, quoted transaction table, running balances computed here.
 * Used by parser tests and scripts/gen-scenarios.ts. Synthetic data only.
 */
import { formatPlain } from '../../../../money.ts';
import type { Currency, Minor } from '../../../../types.ts';

export interface ComBankCsvRow {
  txnDate: string; // YYYY-MM-DD
  valueDate?: string; // YYYY-MM-DD, defaults to txnDate
  description: string;
  amount: Minor; // signed: + receipt, - payment
  /** Print this balance instead of the computed one (to build deliberately broken files). */
  printedBalance?: Minor;
}

export interface ComBankCsvSpec {
  accountNumber: string;
  currency: Currency;
  opening: Minor;
  rows: readonly ComBankCsvRow[];
  lineEnding?: '\n' | '\r\n';
}

export interface ComBankCsvOutput {
  text: string;
  bytes: Uint8Array;
  closing: Minor;
  /** Computed running balance after each row (what a correct file prints). */
  balances: Minor[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-08-03' -> '03 Aug 2026' */
export function combankDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d} ${MONTHS[Number(m) - 1] ?? '???'} ${y}`;
}

function amountCell(minor: Minor, currency: Currency): string {
  return `${minor < 0 ? '-' : ''}${formatPlain(minor, currency)}`;
}

function quoted(cells: readonly string[]): string {
  return cells.map((c) => `"${c.replaceAll('"', '""')}"`).join(',');
}

export function writeComBankCsv(spec: ComBankCsvSpec): ComBankCsvOutput {
  const { currency } = spec;
  let running = spec.opening;
  let deposits = 0;
  let withdrawals = 0;
  const balances: Minor[] = [];
  const rowLines = spec.rows.map((row) => {
    running += row.amount;
    balances.push(running);
    if (row.amount > 0) deposits += row.amount;
    else withdrawals -= row.amount;
    return quoted([
      combankDate(row.txnDate),
      combankDate(row.valueDate ?? row.txnDate),
      row.description,
      formatPlain(row.amount < 0 ? -row.amount : 0, currency),
      formatPlain(row.amount > 0 ? row.amount : 0, currency),
      amountCell(row.printedBalance ?? running, currency),
    ]);
  });
  const lines = [
    'Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance',
    '',
    quoted([
      spec.accountNumber,
      currency,
      amountCell(spec.opening, currency),
      formatPlain(deposits, currency),
      formatPlain(withdrawals, currency),
      amountCell(running, currency),
    ]),
    '',
    '',
    quoted(['Transaction Date', 'Effective Date', 'Description', 'Payments', 'Receipts', 'Balance']),
    ...rowLines,
    '',
  ];
  const text = lines.join(spec.lineEnding ?? '\n');
  return { text, bytes: new TextEncoder().encode(text), closing: running, balances };
}
