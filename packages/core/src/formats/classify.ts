/**
 * How a learned statement's rows are classified before rules (ARCHITECTURE §5.2 step 8). A learned
 * bank has no plug-in that knows its wording, so this is deliberately conservative: only words that
 * mean the same at every bank file a row by themselves, and everything else is left to the
 * person's rules, merchant history and questions. Pure, never throws.
 */
import { purchaseClass, walletClass } from '../parsers/shared/classify.ts';
import { collapseSpaces } from '../parsers/shared/text.ts';
import type { RowClass, StatementRow } from '../types.ts';

const ATM = /\bATM\b/u;
const INTEREST = /\bINTEREST\b/u;
const TAX = /\b(?:WITHHOLDING|WHT|STAMP DUTY|TAX)\b/u;
const FEE = /\b(?:SERVICE CHARGES?|CHARGES?|CHGS?|FEES?|COMMISSION)\b/u;
/** A bare reference ('100000000001', '000-123456'): a transfer whose other side is unknown. */
const REFERENCE = /^[A-Z0-9/ -]*\d{6,}[A-Z0-9/ -]*$/u;
const LETTERS = /\p{L}{3}/u;

/** The generic classifier every learned template uses. */
export function classifyLearnedRow(row: StatementRow): RowClass {
  const text = collapseSpaces(row.description).toUpperCase();
  const wallet = walletClass(text);
  if (wallet !== null) return wallet;
  if (row.amount < 0 && ATM.test(text)) return { kind: 'atm_withdrawal', location: text };
  // Tax first: 'WHT ON INTEREST' is the tax on interest, not interest.
  if (TAX.test(text)) return { kind: 'tax', label: text, credit: row.amount > 0 };
  if (INTEREST.test(text)) return row.amount > 0 ? { kind: 'interest', label: text } : { kind: 'unknown' };
  if (row.amount < 0 && FEE.test(text)) return { kind: 'fee', label: text };
  if (REFERENCE.test(text) && !LETTERS.test(text)) return { kind: 'transfer', counterparty: text };
  // A bare name may be a shop or a person at an unknown bank: rules, history or a question decide.
  return row.amount < 0 ? purchaseClass(text, 'card') : { kind: 'unknown' };
}
