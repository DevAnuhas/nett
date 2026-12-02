/**
 * Sampath statement particulars -> RowClass (classification before rules, ARCHITECTURE.md §6.3).
 * Families from docs/bank-formats.md; first match wins, in the order below. Sampath prints
 * free-text transfer notes, so anything unmatched that has words is a transfer (the engine asks
 * transfer_or_spend). Labels keep the printed text; counterparties are upper-cased keys.
 */
import type { RowClass, StatementRow } from '../../../types.ts';
import { normalizeMerchant } from '../../merchant.ts';
import { hasWord, purchaseClass } from '../../shared/classify.ts';
import { collapseSpaces } from '../../shared/text.ts';

const FEE = /^(?:FEE\s*:|SET_QUA_CHRG)|\b(?:CHGS?|CHARGES?)\b/iu;
const INTEREST = /:\s*INT\.?\s*PD\s*:/iu;
const REVERSAL = /^(?:E-?COM\s*\/\s*REV|POS\s*\/\s*REV|REV\s+\d{4}\s+PP)\b\s*(?<merchant>.*)$/iu;
const ECOM = /^E-?COM\b\s*(?<merchant>.*)$/iu;
const POS = /^POS\b[\s/:-]*(?<merchant>.*)$/iu;
const ATM = /^ATM\b[\s/:-]*(?:(?:WDL|WITHDRAWAL|CASH)\b[\s/:-]*)?(?<location>.*)$/iu;
const CASH_DEPOSIT = /^(?:CASH\s+DEPOSIT|CDM|CRM)\b[\s/:-]*(?<location>.*)$/iu;
const TRANSFER = /^(?:CEFT|SLIPS|FUNDS?\s+TRANSFER|IB\s+TRANSFER|TFR)\b[\s/:-]*(?<counterparty>.*)$/iu;

/** One family: returns its class when the (single-spaced) description matches. */
type Family = (d: string) => RowClass | null;

function nonEmpty(text: string | undefined, make: (t: string) => RowClass): RowClass {
  const t = (text ?? '').trim().toUpperCase();
  return t === '' ? { kind: 'unknown' } : make(t);
}

const FAMILIES: readonly Family[] = [
  (d) => (FEE.test(d) ? { kind: 'fee', label: d } : null),
  (d) => (INTEREST.test(d) ? { kind: 'interest', label: d } : null),
  (d) => {
    const g = REVERSAL.exec(d)?.groups;
    return g ? nonEmpty(g.merchant, (m) => ({ kind: 'reversal', merchant: normalizeMerchant(m) })) : null;
  },
  (d) => {
    const g = ECOM.exec(d)?.groups;
    return g ? purchaseClass((g.merchant ?? '').toUpperCase(), 'ecom') : null;
  },
  (d) => {
    const g = POS.exec(d)?.groups;
    return g ? purchaseClass((g.merchant ?? '').toUpperCase(), 'pos') : null;
  },
  (d) => {
    const g = ATM.exec(d)?.groups;
    return g ? nonEmpty(g.location, (location) => ({ kind: 'atm_withdrawal', location })) : null;
  },
  (d) => {
    const g = CASH_DEPOSIT.exec(d)?.groups;
    return g ? { kind: 'cash_deposit', location: (g.location ?? '').trim().toUpperCase() } : null;
  },
  (d) => {
    const g = TRANSFER.exec(d)?.groups;
    if (!g) return null;
    const counterparty = (g.counterparty ?? '').trim().toUpperCase();
    return { kind: 'transfer', counterparty: counterparty === '' ? d.toUpperCase() : counterparty };
  },
];

function classify(row: StatementRow): RowClass {
  const d = collapseSpaces(row.description);
  if (!hasWord(d)) return { kind: 'unknown' };
  for (const family of FAMILIES) {
    const result = family(d);
    if (result) return result;
  }
  return { kind: 'transfer', counterparty: d.toUpperCase() };
}

/** Classifies one Sampath statement row. Never throws. */
export function classifySampathRow(row: StatementRow): RowClass {
  try {
    return classify(row);
  } catch {
    return { kind: 'unknown' };
  }
}
