/** Purchase-like rows: classified by rule/template/history, uncategorised, ATM, refunds (§5.2 steps 8-9). */
import { atmWithdrawal, movement, walletPassThrough } from '../ledger/drafts.ts';
import type { Counter, DraftMeta } from '../ledger/drafts.ts';
import { categorizeQuestion, feePatternQuestion } from '../questions/drafts.ts';
import { CONFIDENCE } from '../rules/classify.ts';
import type { Classification, ClassifyingAction } from '../rules/classify.ts';
import { stripVolatile } from '../rules/text.ts';
import type { RowClass, StatementRow, TxnKind } from '../types.ts';
import { choiceFor, counterFor } from './actions.ts';
import { foldedFee } from './fees.ts';
import { findRefundOriginal } from './refunds.ts';
import {
  facts,
  leg,
  plain,
  push,
  role,
  rowMerchant,
  rowMeta,
  rowPurchaseDate,
  simple,
  walletPlace,
} from './row-context.ts';
import type { RowState } from './row-context.ts';
import type { PlannedQuestion, TxnRef } from './types.ts';

/** Rule / template / history classified the row. */
export function createClassified(
  state: RowState,
  row: StatementRow,
  cls: RowClass,
  c: Exclude<Classification, { source: 'none' }>,
): TxnRef {
  const merchant = rowMerchant(cls);
  const meta: DraftMeta = {
    ...rowMeta(row, merchant, c.confidence),
    projectId: c.projectId,
    ruleId: c.source === 'rule' ? c.ruleId : null,
  };
  const counter = counterFor(c.action);
  const draft =
    cls.kind === 'wallet'
      ? walletPassThrough({
          meta,
          from: leg(state, row),
          wallet: walletPlace(state, cls.wallet),
          amount: row.amount,
          currency: state.input.place.currency,
          counter,
        })
      : movement({
          meta,
          kind: kindForClassified(c, row.amount < 0),
          leg: leg(state, row),
          signedAmount: row.amount,
          currency: state.input.place.currency,
          counter,
        });
  return push(
    state,
    plain(draft, row, {
      appliedRuleIds: c.appliedRuleIds,
      templateId: c.source === 'template' ? c.templateId : null,
    }),
  );
}

function kindForClassified(c: Exclude<Classification, { source: 'none' }>, debit: boolean): TxnKind {
  switch (c.action.type) {
    case 'categorize': {
      return debit ? 'purchase' : 'refund';
    }
    case 'split': {
      return debit ? 'shared_bill' : 'refund';
    }
    case 'person': {
      return 'settlement';
    }
    case 'transfer': {
      return 'transfer';
    }
    case 'income': {
      return 'income';
    }
    default: {
      return 'other';
    }
  }
}

/** Nothing classified a purchase-like row: Uncategorised + categorize question. */
export function createUncategorised(
  state: RowState,
  row: StatementRow,
  cls: RowClass,
  projectId: string | null,
): TxnRef {
  const merchant = rowMerchant(cls);
  const meta = { ...rowMeta(row, merchant, CONFIDENCE.unknown), projectId };
  const counter: Counter = { kind: 'place', place: role('uncategorised') };
  const draft =
    cls.kind === 'wallet'
      ? walletPassThrough({
          meta,
          from: leg(state, row),
          wallet: walletPlace(state, cls.wallet),
          amount: row.amount,
          currency: state.input.place.currency,
          counter,
        })
      : simple(state, row, {
          kind: row.amount < 0 ? 'purchase' : 'refund',
          counter,
          merchant,
          confidence: CONFIDENCE.unknown,
        });
  const finalDraft = { ...draft, projectId };
  const direction = row.amount < 0 ? 'debit' : 'credit';
  const recent = merchant === null ? undefined : state.input.context.classify.history.get(merchant);
  const guessAction = recent?.find((a): a is ClassifyingAction => a.type !== 'tag');
  const guess = guessAction ? choiceFor(guessAction, state.input.context.pool, direction) : null;
  const question = categorizeQuestion({
    env: state.input.context.env,
    subject: { kind: 'new' },
    facts: facts(state, row, merchant),
    pool: state.input.context.pool,
    guess,
    placeId: state.input.place.id,
  });
  return push(state, plain(finalDraft, row, { questions: [{ draft: question }] }));
}

/** ATM row: cash, splitting a folded fee by the bank's pattern (or asking once about the remainder). */
export function createAtm(state: RowState, row: StatementRow): TxnRef {
  const ctx = state.input.context;
  const fee = foldedFee(row.amount, ctx.fees);
  const draft = atmWithdrawal({
    meta: rowMeta(row, null, CONFIDENCE.builtin),
    from: leg(state, row),
    amount: -row.amount,
    feeMinor: fee.kind === 'split' ? fee.feeMinor : 0,
    currency: state.input.place.currency,
  });
  if (fee.kind === 'split') state.counts.feesSplit += 1;
  const questions: PlannedQuestion[] =
    fee.kind === 'ask'
      ? [
          {
            draft: feePatternQuestion({
              env: ctx.env,
              subject: { kind: 'new' },
              bankCode: state.input.place.bankCode ?? 'unknown',
              placeName: state.input.place.name,
              amount: { minor: -row.amount, currency: state.input.place.currency },
              remainderMinor: fee.remainderMinor,
              date: rowPurchaseDate(row),
            }),
          },
        ]
      : [];
  return push(state, plain(draft, row, { questions }));
}

/** A reversal (or a credit on a wallet): a refund linked to its original, else Uncategorised + question. */
export function createRefund(state: RowState, row: StatementRow, cls: RowClass): TxnRef {
  const merchant = rowMerchant(cls) ?? stripVolatile(row.description);
  const original = findRefundOriginal(state.originals, {
    amount: row.amount,
    date: rowPurchaseDate(row),
    name: merchant,
  });
  if (!original) return createUncategorised(state, row, cls, null);
  const counter: Counter = {
    kind: 'weighted',
    places: original.counter.map((c) => ({ place: c.place, weight: Math.abs(c.amount) })),
  };
  const meta = rowMeta(row, rowMerchant(cls), CONFIDENCE.builtin);
  const draft =
    cls.kind === 'wallet'
      ? walletPassThrough({
          meta,
          from: leg(state, row),
          wallet: walletPlace(state, cls.wallet),
          amount: row.amount,
          currency: state.input.place.currency,
          counter,
        })
      : movement({
          meta,
          kind: 'refund',
          leg: leg(state, row),
          signedAmount: row.amount,
          currency: state.input.place.currency,
          counter,
        });
  original.refunded += row.amount;
  const ref = push(state, plain({ ...draft, kind: 'refund' }, row));
  state.links.push({ kind: 'refund_of', from: ref, to: original.ref });
  state.counts.refundsLinked += 1;
  return ref;
}
