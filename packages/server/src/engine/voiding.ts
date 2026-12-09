/** Voiding: never for statement-backed (or opening-folded) transactions (§3.4, DB trigger too). */
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { closeQuestions } from '../questions-store.ts';
import { restoreHeldMessages } from './feed-holds.ts';
import type { TxnSnapshot } from './reclassify.ts';

export async function voidTxn(ctx: Ctx, txn: TxnSnapshot, reason: string): Promise<void> {
  if (txn.state === 'void') return;
  if (txn.lines.some((l) => l.statementBacked || l.clearState === 'cleared' || l.clearState === 'opening')) {
    throw new NettError('conflict', 'a transaction the bank statement confirms cannot be voided');
  }
  const trimmed = reason.trim().slice(0, 200);
  if (trimmed.length === 0) throw new NettError('invalid_input', 'a reason is required');
  await ctx.tx`update nett.transactions set state = 'void', void_reason = ${trimmed}, review_reason = null where id = ${txn.id}`;
  await closeQuestions(ctx, { transactionIds: [txn.id] }, 'superseded');
  // Give back any held bank message this payment had settled, so it is held and seen again
  // (D-128). Every void does: through here (Undo, the app's /void, an answer, an AI undo), and the
  // first statement's replacement of typed starting balances (import-write, which a feed link can
  // have settled into). The one other direct void, a bank cancellation SMS, voids only an SMS
  // estimate no bank feed links (sms-load openAuths); a settled payment is a manual add, a feed
  // posting or a feed-linked entry, never that.
  await restoreHeldMessages(ctx, txn.id);
}
