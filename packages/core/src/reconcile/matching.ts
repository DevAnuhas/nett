/**
 * Matching statement rows to pending estimates (ARCHITECTURE.md §5.2 step 7, D-008).
 * Same signed amount, purchase date P with txnDate in [P-1, P+6] (or the value date in that
 * window). FX estimates match within ±5 % when the merchant similarity is >= 0.6. Scored by closer
 * date, then merchant similarity, then older first; one-to-one, greedy by best score.
 */
import { addDays, daysBetween } from '../ledger/dates.ts';
import { merchantSimilarity, textKey } from '../rules/text.ts';
import type { Currency, Minor } from '../types.ts';
import type { PendingLine } from './types.ts';

export const MATCH_WINDOW = { from: -1, to: 6 } as const;
export const FX_TOLERANCE_PERCENT = 5;
export const FX_MIN_SIMILARITY = 0.6;
/** Non-FX estimate whose amount differs: matched only with a near-identical merchant, within 10 %. */
export const MISMATCH_TOLERANCE_PERCENT = 10;
export const MISMATCH_MIN_SIMILARITY = 0.8;

export interface MatchableRow {
  seq: number;
  txnDate: string;
  valueDate: string | null;
  amount: Minor;
  description: string;
  /** Merchant from the row class, when the bank names one. */
  merchant: string | null;
}

export type MatchMode = 'exact' | 'fx' | 'mismatch';

export interface Match {
  rowSeq: number;
  line: PendingLine;
  mode: MatchMode;
  similarity: number;
  dateDistance: number;
}

/** |days| from the purchase date to the closest of txnDate / valueDate inside the window, or null. */
export function windowDistance(
  purchaseDate: string,
  row: Pick<MatchableRow, 'txnDate' | 'valueDate'>,
  window: { from: number; to: number } = MATCH_WINDOW,
): number | null {
  const dates = row.valueDate === null ? [row.txnDate] : [row.txnDate, row.valueDate];
  let best: number | null = null;
  for (const date of dates) {
    const d = daysBetween(purchaseDate, date);
    if (d >= window.from && d <= window.to && (best === null || Math.abs(d) < best)) best = Math.abs(d);
  }
  return best;
}

/** Similarity of an estimate's merchant/description to a row's merchant/description. */
export function rowSimilarity(
  line: Pick<PendingLine, 'merchant' | 'description'>,
  row: MatchableRow,
): number {
  const name = line.merchant ?? line.description;
  return Math.max(
    row.merchant === null ? 0 : merchantSimilarity(name, row.merchant),
    merchantSimilarity(name, row.description),
  );
}

function withinPercent(a: Minor, b: Minor, percent: number): boolean {
  return Math.abs(a - b) * 100 <= percent * Math.abs(b);
}

function isFx(line: PendingLine, currency: Currency): boolean {
  return line.original !== null && line.original.currency !== currency;
}

/** An estimate as the matcher scores it: its ledger amount and currency, and whether it was converted. */
export interface ScoredEstimate {
  amount: Minor;
  currency: Currency;
  /** Converted from another currency at an indicative rate (an FX SMS). */
  fx: boolean;
}

/**
 * How a bank amount could be this estimate, by the statement matcher's rules, or null. Same
 * currency and sign always; then equal (`exact`), an FX estimate within 5 % at similarity >= 0.6
 * (`fx`), or any other estimate within 10 % at similarity >= 0.8 (`mismatch`). Dates are the
 * caller's: `matchEstimates` uses its window, the bank feed's duplicate checks a wider one.
 */
export function estimateMode(
  bank: Minor,
  estimate: ScoredEstimate,
  currency: Currency,
  similarity: number,
): MatchMode | null {
  if (estimate.currency !== currency || Math.sign(estimate.amount) !== Math.sign(bank)) return null;
  if (bank === estimate.amount) return 'exact';
  if (estimate.fx) {
    return withinPercent(bank, estimate.amount, FX_TOLERANCE_PERCENT) && similarity >= FX_MIN_SIMILARITY
      ? 'fx'
      : null;
  }
  return withinPercent(bank, estimate.amount, MISMATCH_TOLERANCE_PERCENT) &&
    similarity >= MISMATCH_MIN_SIMILARITY
    ? 'mismatch'
    : null;
}

function knownNames(list: readonly (string | null | undefined)[]): string[] {
  return list.filter((name): name is string => name !== null && name !== undefined && textKey(name) !== '');
}

/**
 * Similarity for a possible-duplicate check: the best pair of names, as `rowSimilarity` scores
 * them. A side with no name, or none with a letter or digit, cannot rule a match out, so it scores 1.
 */
export function possibleSimilarity(
  names: readonly (string | null | undefined)[],
  others: readonly (string | null | undefined)[],
): number {
  const left = knownNames(names);
  const right = knownNames(others);
  if (left.length === 0 || right.length === 0) return 1;
  return Math.max(...left.flatMap((a) => right.map((b) => merchantSimilarity(a, b))));
}

const MODE_RANK: Record<MatchMode, number> = { exact: 0, fx: 1, mismatch: 2 };

function compareMatches(a: Match, b: Match): number {
  return (
    MODE_RANK[a.mode] - MODE_RANK[b.mode] ||
    a.dateDistance - b.dateDistance ||
    b.similarity - a.similarity ||
    (a.line.purchaseDate < b.line.purchaseDate ? -1 : Number(a.line.purchaseDate > b.line.purchaseDate)) ||
    (a.line.createdAt < b.line.createdAt ? -1 : Number(a.line.createdAt > b.line.createdAt)) ||
    (a.line.lineId < b.line.lineId ? -1 : Number(a.line.lineId > b.line.lineId)) ||
    a.rowSeq - b.rowSeq
  );
}

function greedy(candidates: Match[], usedRows: Set<number>, usedLines: Set<string>): Match[] {
  const out: Match[] = [];
  for (const c of candidates.toSorted(compareMatches)) {
    if (usedRows.has(c.rowSeq) || usedLines.has(c.line.lineId)) continue;
    usedRows.add(c.rowSeq);
    usedLines.add(c.line.lineId);
    out.push(c);
  }
  return out;
}

/**
 * Assigns rows to pending lines one-to-one. Exact and FX matches first; then, among what is left,
 * non-FX estimates with a near-identical merchant whose amount differs by at most 10 % (the
 * statement amount wins and the transaction goes to review as amount_mismatch).
 */
export function matchEstimates(
  rows: readonly MatchableRow[],
  lines: readonly PendingLine[],
  currency: Currency,
): Match[] {
  const first: Match[] = [];
  const second: Match[] = [];
  for (const row of rows) {
    for (const line of lines) {
      const dateDistance = line.feedBookedOn === row.txnDate ? 0 : windowDistance(line.purchaseDate, row);
      if (dateDistance === null) continue;
      const similarity = rowSimilarity(line, row);
      const estimate = { amount: line.amount, currency: line.currency, fx: isFx(line, currency) };
      const mode = estimateMode(row.amount, estimate, currency, similarity);
      if (mode !== null) {
        (mode === 'mismatch' ? second : first).push({
          rowSeq: row.seq,
          line,
          mode,
          similarity,
          dateDistance,
        });
      }
    }
  }
  const usedRows = new Set<number>();
  const usedLines = new Set<string>();
  return [...greedy(first, usedRows, usedLines), ...greedy(second, usedRows, usedLines)];
}

/**
 * What lines on Unassigned payment a statement could match at all (D-070): the import
 * loads and locks only these, not every Unassigned entry of any date, so a card's SMS never waits
 * for an import of another account over a receipt neither of them can take. A superset of what
 * `matchEstimates` matches: its own currency; an amount within the widest tolerance of some row's
 * (`mismatch`, which covers `fx`), same sign; a purchase date inside some row's window.
 */
export interface UnassignedReach {
  currency: Currency;
  /** Purchase dates, inclusive: the earliest row date's window start to the latest's window end. */
  from: string;
  to: string;
  /** Row amounts, signed. */
  amounts: Minor[];
  tolerancePercent: number;
}

export const REACH_TOLERANCE_PERCENT = Math.max(MISMATCH_TOLERANCE_PERCENT, FX_TOLERANCE_PERCENT);

/** Null when there are no rows (nothing on Unassigned can be matched). */
export function unassignedReach(
  rows: readonly Pick<MatchableRow, 'txnDate' | 'valueDate' | 'amount'>[],
  currency: Currency,
): UnassignedReach | null {
  const dates = rows
    .flatMap((r) => (r.valueDate === null ? [r.txnDate] : [r.txnDate, r.valueDate]))
    .toSorted();
  const [first] = dates;
  const last = dates.at(-1);
  if (first === undefined || last === undefined) return null;
  return {
    currency,
    // windowDistance: date - P in [from, to], so P in [date - to, date - from].
    from: addDays(first, -MATCH_WINDOW.to),
    to: addDays(last, -MATCH_WINDOW.from),
    amounts: rows.map((r) => r.amount),
    tolerancePercent: REACH_TOLERANCE_PERCENT,
  };
}

/** The SQL filter of `unassignedReach`, as a predicate (tests hold the two together). */
export function withinReach(
  line: Pick<PendingLine, 'currency' | 'amount' | 'purchaseDate'>,
  reach: UnassignedReach,
): boolean {
  return (
    line.currency === reach.currency &&
    line.purchaseDate >= reach.from &&
    line.purchaseDate <= reach.to &&
    reach.amounts.some(
      (a) =>
        Math.sign(a) === Math.sign(line.amount) &&
        Math.abs(a - line.amount) * 100 <= reach.tolerancePercent * Math.abs(line.amount),
    )
  );
}
