/** Owner: engine builder. Timeline queries. */
import type { Ctx } from './db.ts';
import type { Page, TransactionDetail, TransactionFilter, TransactionListItem } from './contracts.ts';
import { loadDetail } from './engine/detail.ts';
import { listPage } from './engine/list.ts';
import { loadPlaces } from './engine/places.ts';

export async function listTransactions(
  ctx: Ctx,
  filter: TransactionFilter,
): Promise<Page<TransactionListItem>> {
  return listPage(ctx, await loadPlaces(ctx), filter);
}

export async function getTransaction(ctx: Ctx, transactionId: string): Promise<TransactionDetail> {
  return loadDetail(ctx, await loadPlaces(ctx), transactionId);
}
