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
import { notImplementedAsync } from './errors.ts';

export async function addTransaction(_ctx: Ctx, _input: AddTransactionInput): Promise<TransactionDetail> {
  return notImplementedAsync('addTransaction');
}
export async function editTransaction(_ctx: Ctx, _input: EditTransactionInput): Promise<TransactionDetail> {
  return notImplementedAsync('editTransaction');
}
/** Not allowed for statement-backed transactions (DB enforces too). */
export async function voidTransaction(_ctx: Ctx, _transactionId: string, _reason: string): Promise<void> {
  return notImplementedAsync('voidTransaction');
}
export async function attachReceipt(_ctx: Ctx, _input: AttachReceiptInput): Promise<AttachReceiptResult> {
  return notImplementedAsync('attachReceipt');
}
export async function recordCashCount(_ctx: Ctx, _input: RecordCashCountInput): Promise<CashCountResult> {
  return notImplementedAsync('recordCashCount');
}
export async function settlePerson(_ctx: Ctx, _input: SettlePersonInput): Promise<TransactionDetail> {
  return notImplementedAsync('settlePerson');
}
export async function upsertSharedBillTemplate(
  _ctx: Ctx,
  _input: SharedBillTemplateInput,
): Promise<{ id: string }> {
  return notImplementedAsync('upsertSharedBillTemplate');
}
