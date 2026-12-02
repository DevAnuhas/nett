/**
 * ComBank statement descriptions -> RowClass (classification before rules, ARCHITECTURE.md §6.3).
 * Families from docs/bank-formats.md; first match wins, in the order below.
 */
import type { RowClass, StatementRow } from '../../../types.ts';
import { normalizeMerchant } from '../../merchant.ts';
import { bareTransferClass, hasWord, purchaseClass, walletClass } from '../../shared/classify.ts';
import { collapseSpaces } from '../../shared/text.ts';

const CEFT_FEE = /^IB\s+CEFT\s+CHGS?\b\s*(?<payee>.*)$/u;
const REVERSAL = /^(?:PUR\s+REV|RETURN\s+SAV)\b\s*(?<merchant>.*)$/u;
const PURCHASE = /^PURCHASE\b\s*(?<merchant>.*)$/u;
const WITHDRAWAL = /^(?:ATM\s+)?WITHDRAWAL\b\s*(?<location>.*)$/u;
const CRM_DEPOSIT = /^DEPOSIT\s*-\s*(?<location>.+?)\s+CRM\d*(?:\s+BR)?$/u;
const CASH_DEPOSIT = /^CASH\s+DEPOSIT\b\s*(?<location>.*)$/u;
const TAX = /\b(?:ADVANCE\s+INCOME\s+TAX|ADV\.?\s*INCOME\s+TA?X|WITHHOLDING\s+TAX|WHT)\b/u;
const INTEREST = /\bINTEREST\b/u;
const CHARGE = /\b(?:CHGS?|CHARGES?|FEES?|COMMISSION)\b/u;
/** Money moved into a fixed deposit: a transfer to an investment place. */
const FIXED_DEPOSIT = /^(?:FD|FIXED\s+DEPOSIT)\b/u;
const TRANSFER = /^(?:IB\s+)?(?:CEFT|TFR|TRANSFER|FUND\s+TRANSFER|SLIPS)\b[\s/:-]*(?<counterparty>.+)$/u;

function unknownIfEmpty(text: string | undefined, make: (t: string) => RowClass): RowClass {
  const t = (text ?? '').trim();
  return t === '' ? { kind: 'unknown' } : make(t);
}

/** One family: returns its class when the (upper-cased, single-spaced) description matches. */
type Family = (d: string, row: StatementRow) => RowClass | null;

const ceftFee: Family = (d) => {
  const g = CEFT_FEE.exec(d)?.groups;
  if (!g) return null;
  const payee = (g.payee ?? '').trim();
  return payee === ''
    ? { kind: 'fee', label: 'IB CEFT CHGS' }
    : { kind: 'fee', label: 'IB CEFT CHGS', relatedPayee: payee };
};

const reversal: Family = (d) => {
  const g = REVERSAL.exec(d)?.groups;
  return g ? unknownIfEmpty(g.merchant, (m) => ({ kind: 'reversal', merchant: normalizeMerchant(m) })) : null;
};

const purchase: Family = (d) => {
  const g = PURCHASE.exec(d)?.groups;
  return g ? purchaseClass(g.merchant ?? '', 'card') : null;
};

const wallet: Family = (d) => walletClass(d);

const atmWithdrawal: Family = (d) => {
  const g = WITHDRAWAL.exec(d)?.groups;
  return g ? unknownIfEmpty(g.location, (location) => ({ kind: 'atm_withdrawal', location })) : null;
};

const cashDeposit: Family = (d) => {
  const g = CRM_DEPOSIT.exec(d)?.groups ?? CASH_DEPOSIT.exec(d)?.groups;
  return g ? { kind: 'cash_deposit', location: (g.location ?? '').trim() } : null;
};

/** Credit = money back from the tax office, decided by the sign (ADV.INCOME TX CREDIT is +). */
const tax: Family = (d, row) => (TAX.test(d) ? { kind: 'tax', label: d, credit: row.amount > 0 } : null);

const interest: Family = (d) => (INTEREST.test(d) ? { kind: 'interest', label: d } : null);

const charge: Family = (d) => (CHARGE.test(d) ? { kind: 'fee', label: d } : null);

const fixedDeposit: Family = (d) => (FIXED_DEPOSIT.test(d) ? { kind: 'transfer', counterparty: d } : null);

const transfer: Family = (d) => {
  const g = TRANSFER.exec(d)?.groups;
  return g ? unknownIfEmpty(g.counterparty, (counterparty) => ({ kind: 'transfer', counterparty })) : null;
};

const FAMILIES: readonly Family[] = [
  ceftFee,
  reversal,
  purchase,
  wallet,
  atmWithdrawal,
  cashDeposit,
  tax,
  interest,
  charge,
  fixedDeposit,
  transfer,
  (d) => bareTransferClass(d),
];

function classify(row: StatementRow): RowClass {
  const d = collapseSpaces(row.description).toUpperCase();
  if (!hasWord(d)) return { kind: 'unknown' };
  for (const family of FAMILIES) {
    const result = family(d, row);
    if (result) return result;
  }
  return { kind: 'unknown' };
}

/** Classifies one ComBank statement row. Never throws. */
export function classifyComBankRow(row: StatementRow): RowClass {
  try {
    return classify(row);
  } catch {
    return { kind: 'unknown' };
  }
}
