/** Owner: engine builder. Manual entries, receipts, cash counts, people, shared bills. ARCHITECTURE.md §5.3-5.6 */
import type { Ctx } from './db.ts';
import type {
  AddTransactionInput,
  AttachReceiptInput,
  AttachReceiptResult,
  CashCountResult,
  EditTransactionInput,
  RecordCashCountInput,
  SettlePersonInput,
  SharedBillTemplateInput,
  TransactionDetail,
} from './contracts.ts';
import { recordCountAnswering } from './engine/cash.ts';
import { addEntry } from './engine/entry-add.ts';
import { settleEntry } from './engine/entry-settle.ts';
import { editEntry, voidEntry } from './engine/entry-edit.ts';
import { attach } from './engine/receipts.ts';
import { upsertTemplate } from './engine/templates.ts';
import { getTransaction } from './transactions.ts';

export async function addTransaction(ctx: Ctx, input: AddTransactionInput): Promise<TransactionDetail> {
  return getTransaction(ctx, await addEntry(ctx, input));
}
export async function editTransaction(ctx: Ctx, input: EditTransactionInput): Promise<TransactionDetail> {
  await editEntry(ctx, input);
  return getTransaction(ctx, input.transactionId);
}
/** Not allowed for statement-backed transactions (DB enforces too). */
export async function voidTransaction(ctx: Ctx, transactionId: string, reason: string): Promise<void> {
  await voidEntry(ctx, transactionId, reason);
}
export async function attachReceipt(ctx: Ctx, input: AttachReceiptInput): Promise<AttachReceiptResult> {
  return attach(ctx, input);
}
export async function recordCashCount(ctx: Ctx, input: RecordCashCountInput): Promise<CashCountResult> {
  return recordCountAnswering(ctx, input);
}
export async function settlePerson(ctx: Ctx, input: SettlePersonInput): Promise<TransactionDetail> {
  return getTransaction(ctx, await settleEntry(ctx, input));
}
export async function upsertSharedBillTemplate(
  ctx: Ctx,
  input: SharedBillTemplateInput,
): Promise<{ id: string }> {
  return upsertTemplate(ctx, input);
}
