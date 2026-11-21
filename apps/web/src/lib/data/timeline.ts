/** Timeline reads: a filtered page of transactions, and one transaction with its evidence. */
import 'server-only';
import { transactions } from '@nett/server';
import type {
  Page,
  TransactionDetail,
  TransactionFilter,
  TransactionListItem,
} from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';

export async function loadTransactions(
  filter: TransactionFilter,
): Promise<Loaded<Page<TransactionListItem>>> {
  return load({
    name: 'timeline.list',
    real: async (ctx) => transactions.listTransactions(ctx, filter),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      if (scenario === 'empty') return { items: [], nextCursor: null };
      return { items: f.filterFixtureTransactions(f.transactions, filter), nextCursor: null };
    },
  });
}

export async function loadTransaction(transactionId: string): Promise<Loaded<TransactionDetail>> {
  return load({
    name: 'timeline.detail',
    real: async (ctx) => transactions.getTransaction(ctx, transactionId),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return f.fixtureDetail(transactionId);
    },
  });
}
