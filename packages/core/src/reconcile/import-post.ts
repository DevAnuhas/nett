/** Import steps after matching: fee links, refund originals, opening fold, never posted (§5.2). */
import { addDays, daysBetween } from '../ledger/dates.ts';
import { openingBalance } from '../ledger/drafts.ts';
import { neverPostedQuestion } from '../questions/drafts.ts';
import { merchantSimilarity, textKey } from '../rules/text.ts';
import type { Minor, RowClass, StatementRow } from '../types.ts';
import type { ImportCounts, ImportPlanInput, OpeningPlan, ReconciledPlan } from './import-types.ts';
import { windowDistance } from './matching.ts';
import { cleanDescription, rowPurchaseDate } from './row-context.ts';
import type { RowState } from './row-context.ts';
import type { Original } from './refunds.ts';
import type { PendingLine, TxnRef } from './types.ts';

/** Estimates dated up to periodEnd - 7 that never posted are flagged (posting can take a week). */
export const NEVER_POSTED_GRACE_DAYS = 7;
export const FEE_LINK_WINDOW_DAYS = 3;
const ASSET_KINDS = new Set(['bank', 'credit_card', 'cash', 'wallet', 'investment']);

export function originalFromLine(line: PendingLine, row: StatementRow): Original {
  return {
    ref: { kind: 'existing', transactionId: line.transactionId },
    date: line.purchaseDate,
    amount: row.amount,
    name: line.merchant ?? line.description,
    counter: line.lines
      .filter((l) => !ASSET_KINDS.has(l.accountKind) && l.lineId !== line.lineId)
      .map((l) => ({ place: { by: 'id', accountId: l.accountId }, amount: l.amount })),
    refunded: 0,
  };
}

/** fee_of: a fee row naming a payee links to an outgoing payment to that payee within 3 days. */
export function feeLinks(
  state: RowState,
  rows: readonly { row: StatementRow; cls: RowClass | undefined; ref: TxnRef }[],
): void {
  for (const fee of rows) {
    if (fee.cls?.kind !== 'fee' || fee.cls.relatedPayee === undefined) continue;
    const payee = textKey(fee.cls.relatedPayee);
    if (payee.length === 0) continue;
    const names = (text: string): boolean =>
      ` ${textKey(text)} `.includes(` ${payee} `) || merchantSimilarity(payee, text) >= 0.6;
    const inFile = rows
      .filter(
        (r) =>
          r !== fee &&
          r.row.amount < 0 &&
          r.cls?.kind !== 'fee' &&
          names(r.row.description) &&
          Math.abs(daysBetween(fee.row.txnDate, r.row.txnDate)) <= FEE_LINK_WINDOW_DAYS,
      )
      .toSorted(
        (a, b) =>
          Math.abs(daysBetween(fee.row.txnDate, a.row.txnDate)) -
          Math.abs(daysBetween(fee.row.txnDate, b.row.txnDate)),
      );
    const existing = state.input.recent.find(
      (t) =>
        t.amount < 0 &&
        t.kind !== 'fee' &&
        names(t.description) &&
        Math.abs(daysBetween(fee.row.txnDate, t.date)) <= FEE_LINK_WINDOW_DAYS,
    );
    const target: TxnRef | null =
      inFile[0]?.ref ?? (existing ? { kind: 'existing', transactionId: existing.transactionId } : null);
    if (target) state.links.push({ kind: 'fee_of', from: fee.ref, to: target });
  }
}

/** A created purchase can be the original of a later refund in the same file. */
export function registerCreatedOriginal(state: RowState, ref: TxnRef, row: StatementRow): void {
  if (ref.kind !== 'new' || row.amount >= 0) return;
  const txn = state.created[ref.index];
  if (!txn) return;
  const wallets = new Set(state.input.wallets.values());
  const counter = txn.draft.lines
    .slice(1)
    .filter((l) => !(l.place.by === 'id' && wallets.has(l.place.accountId)))
    .filter((l) => !(l.place.by === 'role' && l.place.role === 'cash_wallet'))
    .map((l) => ({ place: l.place, amount: l.amount }));
  state.originals.push({
    ref,
    date: rowPurchaseDate(row),
    amount: row.amount,
    name: txn.draft.merchant ?? txn.draft.description,
    counter,
    refunded: 0,
  });
}

/** Step 6, first import: fold pre-period estimates into the opening and plug the rest. */
export function planOpening(
  input: ImportPlanInput,
  candidates: readonly PendingLine[],
  opts: { matchedLines: ReadonlySet<string>; effectiveOpening: Minor; counts: ImportCounts },
): OpeningPlan {
  const { matchedLines, effectiveOpening, counts } = opts;
  const { statement, place } = input;
  const clearedOn = addDays(statement.periodStart, -1);
  const fold = candidates.filter(
    (l) => !l.onUnassigned && !matchedLines.has(l.lineId) && l.purchaseDate < statement.periodStart,
  );
  const foldedTotal = fold.reduce((sum, l) => sum + l.amount, 0);
  const plug = openingBalance({
    meta: {
      state: 'confirmed',
      source: 'statement',
      purchaseDate: clearedOn,
      postedDate: clearedOn,
      description: `Opening balance of ${place.name}`,
    },
    place: { place: { by: 'id', accountId: place.id } },
    amount: effectiveOpening - foldedTotal,
    currency: place.currency,
  });
  counts.openingAdjusted = true;
  return {
    clearedOn,
    foldLineIds: fold.map((l) => l.lineId),
    foldTxnIds: [...new Set(fold.map((l) => l.transactionId))],
    voidTxnIds: [...input.startingBalanceTxnIds],
    plug,
  };
}

/** Step 11: estimates in [periodStart - 1, periodEnd - 7] that matched nothing. */
export function planNeverPosted(
  input: ImportPlanInput,
  candidates: readonly PendingLine[],
  opts: { matchedLines: ReadonlySet<string>; folded: ReadonlySet<string>; first: boolean; state: RowState },
): ReconciledPlan['neverPosted'] {
  const { statement, place } = input;
  const from = opts.first ? statement.periodStart : addDays(statement.periodStart, -1);
  const to = addDays(statement.periodEnd, -NEVER_POSTED_GRACE_DAYS);
  const flagged = new Set<string>();
  const out: ReconciledPlan['neverPosted'] = [];
  for (const line of candidates) {
    if (
      line.onUnassigned ||
      line.feedBooked === true ||
      opts.matchedLines.has(line.lineId) ||
      opts.folded.has(line.lineId) ||
      line.state !== 'estimated' ||
      input.neverPostedAnswered.has(line.transactionId) ||
      flagged.has(line.transactionId) ||
      line.purchaseDate < from ||
      line.purchaseDate > to
    ) {
      continue;
    }
    flagged.add(line.transactionId);
    const name = line.merchant ?? cleanDescription(line.description);
    const probableIndex = opts.state.created.findIndex(
      (t) =>
        t.rowSeq !== null &&
        Math.sign(t.draft.lines[0]?.amount ?? 0) === Math.sign(line.amount) &&
        merchantSimilarity(name, t.draft.merchant ?? t.draft.description) >= 0.6 &&
        windowDistance(line.purchaseDate, {
          txnDate: t.draft.postedDate ?? t.draft.purchaseDate,
          valueDate: t.draft.purchaseDate,
        }) !== null,
    );
    const probable = opts.state.created[probableIndex];
    const question = neverPostedQuestion({
      env: input.context.env,
      transactionId: line.transactionId,
      placeName: place.name,
      facts: {
        amount: { minor: Math.abs(line.amount), currency: line.currency },
        direction: line.amount < 0 ? 'out' : 'in',
        date: line.purchaseDate,
        counterparty: name,
        preposition: line.merchant === null ? 'to' : 'at',
      },
      probableRow: probable
        ? {
            transactionId: `new:${probableIndex}`,
            amount: { minor: Math.abs(probable.draft.lines[0]?.amount ?? 0), currency: line.currency },
            date: probable.draft.purchaseDate,
          }
        : null,
    });
    out.push({
      transactionId: line.transactionId,
      question: probable
        ? {
            draft: question,
            contextRefs: { duplicateOfTransactionId: { kind: 'new', index: probableIndex } },
          }
        : { draft: question },
    });
  }
  opts.state.counts.flaggedNeverPosted = out.length;
  opts.state.counts.questionsRaised += out.length;
  return out;
}

/** Refund originals known before this file: recent transactions on the place. */
export function originalsFromRecent(input: ImportPlanInput): Original[] {
  return input.recent.map((t): Original => ({
    ref: { kind: 'existing', transactionId: t.transactionId },
    date: t.date,
    amount: t.amount,
    name: t.merchant ?? t.description,
    counter: t.counter.map((c) => ({ place: { by: 'id', accountId: c.accountId }, amount: c.amount })),
    refunded: t.refundedMinor,
  }));
}
