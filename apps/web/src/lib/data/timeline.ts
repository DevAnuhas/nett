/** Timeline reads: a filtered page of transactions, and one transaction with its evidence. */
import 'server-only';
import { transactions } from '@nett/server';
import type {
  Page,
  TransactionDetail,
  TransactionFilter,
  TransactionListItem,
} from '@nett/server/contracts.ts';
import { parseTimelineQuery } from '@/lib/timeline/query';
import type { RawParams } from '@/lib/timeline/query';
import { timelineTitle } from '@/lib/timeline/title';
import { loadBalances } from './home';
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

/** Names of the owner's money places, for row titles; null when the balances could not be read. */
export async function loadOwnPlaceNames(): Promise<readonly string[] | null> {
  const balances = await loadBalances();
  return balances.ok ? balances.data.map((a) => a.name) : null;
}

/** The page heading: the account's name on a scoped timeline (shares Home's cached balances read). */
export async function loadTimelineTitle(searchParams: Promise<RawParams>): Promise<string> {
  const { account } = parseTimelineQuery(await searchParams);
  if (account === null) return timelineTitle(null, null);
  const balances = await loadBalances();
  return timelineTitle(account, balances.ok ? balances.data : null);
}
