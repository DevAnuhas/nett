/** Applying an answer's action (ARCHITECTURE.md §6.2). Every branch runs in the caller's transaction. */
import type { OptionAction } from '@nett/core/types.ts';
import type { ClassifyingAction } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import type { Places } from './places.ts';
import { contextString, contextStrings } from './question-rows.ts';
import type { QuestionDbRow } from './question-rows.ts';
import { classifiedByActor, loadSnapshot, reclassify, recordAssetSale } from './reclassify.ts';
import type { TxnSnapshot } from './reclassify.ts';
import { applySetupAction } from './answer-extras.ts';
import type { ApplyResult } from './answer-extras.ts';
import { voidTxn } from './voiding.ts';
import { insertLinks } from './write.ts';

export function isClassifying(action: OptionAction): action is ClassifyingAction {
  return ['categorize', 'person', 'split', 'transfer', 'income'].includes(action.type);
}

async function subject(ctx: Ctx, places: Places, q: QuestionDbRow): Promise<TxnSnapshot> {
  if (q.transaction_id === null) {
    throw new NettError('invalid_input', 'this question is not about a transaction');
  }
  return loadSnapshot(ctx, places, q.transaction_id);
}

/** keep: the estimate stays (never_posted "still pending"); a cancellation that matched nothing is closed. */
async function keep(ctx: Ctx, q: QuestionDbRow): Promise<void> {
  if (q.transaction_id !== null) {
    await ctx.tx`
      update nett.transactions set state = 'estimated', review_reason = null
      where id = ${q.transaction_id} and state = 'needs_review'`;
  }
  const eventId = contextString(q.context, 'eventId');
  if (eventId !== null) await ctx.tx`update nett.sms_events set resolution = 'none' where id = ${eventId}`;
}

async function voidOne(ctx: Ctx, places: Places, q: QuestionDbRow, transactionId: string): Promise<void> {
  const candidates = contextStrings(q.context, 'candidateIds');
  if (candidates.length > 0 && !candidates.includes(transactionId)) {
    throw new NettError('invalid_input', 'that transaction is not one of the candidates');
  }
  const txn = await loadSnapshot(ctx, places, transactionId);
  await voidTxn(ctx, txn, 'Cancelled by the bank');
  const eventId = contextString(q.context, 'eventId');
  if (eventId !== null) {
    await ctx.tx`update nett.sms_events set resolution = 'voided', linked_transaction_id = ${transactionId} where id = ${eventId}`;
  }
}

export type { ApplyResult } from './answer-extras.ts';

/** Applies one action; classifying actions reclassify the subject transaction's non-money side. */
export async function applyAction(
  ctx: Ctx,
  places: Places,
  q: QuestionDbRow,
  answer: { action: OptionAction; cashCountedMinor?: number; confirmNotDuplicate?: boolean },
): Promise<ApplyResult> {
  const { action } = answer;
  if (isClassifying(action)) {
    const txn = await subject(ctx, places, q);
    await reclassify(ctx, places, txn, {
      action,
      ruleId: null,
      confidence: 100,
      classifiedVia: classifiedByActor(ctx.actor.type, 'answer'),
    });
    return { transactionId: txn.id };
  }
  switch (action.type) {
    case 'void': {
      const txn = await subject(ctx, places, q);
      const duplicateOf =
        action.reason === 'duplicate' ? contextString(q.context, 'duplicateOfTransactionId') : null;
      // A bank message settled into the duplicate moves to the payment kept, when it is exactly that one.
      await voidTxn(ctx, txn, action.reason, { keptId: duplicateOf });
      if (duplicateOf !== null) {
        await insertLinks(ctx, [{ kind: 'duplicate_of', from: txn.id, to: duplicateOf }]);
      }
      return { transactionId: txn.id };
    }
    case 'asset_sale': {
      const txn = await subject(ctx, places, q);
      await recordAssetSale(ctx, places, txn);
      return { transactionId: txn.id };
    }
    case 'keep': {
      await keep(ctx, q);
      return { transactionId: q.transaction_id };
    }
    case 'void_transaction': {
      await voidOne(ctx, places, q, action.transactionId);
      return { transactionId: action.transactionId };
    }
    case 'route_account':
    case 'new_account':
    case 'fee_split':
    case 'no_fee':
    case 'accept_statement_amount':
    case 'confirm_savings':
    case 'skip_savings':
    case 'cash_count':
    case 'sms_out':
    case 'sms_in':
    case 'sms_dismiss': {
      return applySetupAction(ctx, places, q, { ...answer, action });
    }
    case 'something_else': {
      throw new NettError('invalid_input', 'give a custom answer for "something else"');
    }
    default: {
      throw new NettError('invalid_input', 'choose an option or give a custom answer');
    }
  }
}
