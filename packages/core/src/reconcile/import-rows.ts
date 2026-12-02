/**
 * Creating transactions for statement rows that matched no estimate (ARCHITECTURE.md §5.2 steps
 * 8-10): own-transfer pairing, rules / templates / history, then the row class built-ins (fees,
 * interest, tax, ATM with folded fees, cash deposits, refunds, wallets, transfers), else a question.
 */
import { cashDeposit } from '../ledger/drafts.ts';
import { CONFIDENCE, classify } from '../rules/classify.ts';
import type { PlaceRef, RowClass, StatementRow, TxnKind } from '../types.ts';
import { classifySubject, leg, plain, push, role, rowMerchant, rowMeta, simple } from './row-context.ts';
import type { RowState } from './row-context.ts';
import { createAtm, createClassified, createRefund, createUncategorised } from './row-purchases.ts';
import { createTransferLike, tryPair } from './row-transfers.ts';
import type { TxnRef } from './types.ts';

export type { RowState } from './row-context.ts';
export { cleanDescription, rowPurchaseDate } from './row-context.ts';

/** Credits that look like money coming back for an earlier purchase (planned after the other rows). */
export function isRefundLike(row: StatementRow, cls: RowClass): boolean {
  return row.amount > 0 && (cls.kind === 'reversal' || cls.kind === 'wallet' || cls.kind === 'card_purchase');
}

/** Steps 8-10 for one unmatched row. Returns the transaction the row now backs. */
export function createForRow(state: RowState, row: StatementRow, cls: RowClass): TxnRef | 'paired' {
  const transferish = cls.kind === 'transfer' || cls.kind === 'unknown';
  if (transferish && tryPair(state, row)) return 'paired';
  const merchant = rowMerchant(cls);
  const c = classify(classifySubject(state, row, merchant), state.input.context.classify);
  if (c.source !== 'none') return createClassified(state, row, cls, c);
  const builtin = (kind: TxnKind, place: PlaceRef): TxnRef =>
    push(
      state,
      plain(
        {
          ...simple(state, row, {
            kind,
            counter: { kind: 'place', place },
            merchant: null,
            confidence: CONFIDENCE.builtin,
          }),
          projectId: c.projectId,
        },
        row,
      ),
    );
  switch (cls.kind) {
    case 'fee': {
      state.counts.feeLines += 1;
      return builtin('fee', role('bank_fees'));
    }
    case 'interest': {
      return builtin('interest', role('interest'));
    }
    case 'tax': {
      return builtin('tax', role('tax'));
    }
    case 'atm_withdrawal': {
      return row.amount < 0 ? createAtm(state, row) : createTransferLike(state, row, cls, c.projectId);
    }
    case 'cash_deposit': {
      if (row.amount < 0) return createTransferLike(state, row, cls, c.projectId);
      return push(
        state,
        plain(
          cashDeposit({
            meta: rowMeta(row, null, CONFIDENCE.builtin),
            to: leg(state, row),
            amount: row.amount,
            currency: state.input.place.currency,
          }),
          row,
        ),
      );
    }
    case 'reversal': {
      return row.amount > 0
        ? createRefund(state, row, cls)
        : createUncategorised(state, row, cls, c.projectId);
    }
    case 'wallet': {
      return row.amount > 0
        ? createRefund(state, row, cls)
        : createUncategorised(state, row, cls, c.projectId);
    }
    case 'card_purchase': {
      return row.amount < 0
        ? createUncategorised(state, row, cls, c.projectId)
        : createRefund(state, row, cls);
    }
    case 'transfer':
    case 'unknown': {
      return createTransferLike(state, row, cls, c.projectId);
    }
    default: {
      return createTransferLike(state, row, cls, c.projectId);
    }
  }
}
