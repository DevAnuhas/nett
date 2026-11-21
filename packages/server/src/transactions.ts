/** Owner: engine builder. Timeline queries. */
import type { Ctx } from './db.ts';
import type { Page, TransactionDetail, TransactionFilter, TransactionListItem } from './contracts.ts';
import { notImplementedAsync } from './errors.ts';

export async function listTransactions(
  _ctx: Ctx,
  _filter: TransactionFilter,
): Promise<Page<TransactionListItem>> {
  return notImplementedAsync('listTransactions');
}
export async function getTransaction(_ctx: Ctx, _transactionId: string): Promise<TransactionDetail> {
  return notImplementedAsync('getTransaction');
}
