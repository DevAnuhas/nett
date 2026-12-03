/** Home screen data. Each piece loads on its own so sections stream and fail independently. */
import 'server-only';
import { cache } from 'react';
import { accounts, planning } from '@nett/server';
import type { AccountSummary, SafeToSpend, SpendingReport } from '@nett/server/contracts.ts';
import { homeFailures } from '@/lib/home/failures';
import { investmentViews } from '@/lib/home/investments';
import type { InvestmentView } from '@/lib/home/investments';
import type { HomeFailure } from '@/lib/home/failures';
import { load } from './load';
import type { Loaded } from './load';
import { loadHoldings } from './plan';
import { loadGroupedQueue } from './questions';

/** Cached per request: the hero and the failure check share one read. */
export const loadSafeToSpend = cache(async (): Promise<Loaded<SafeToSpend>> =>
  load({
    name: 'home.safeToSpend',
    real: async (ctx) => planning.getSafeToSpend(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.safeToSpendEmpty : f.safeToSpend;
    },
  }),
);

/** Cached per request: accounts, the hero's basis check and the account header share one read. */
export const loadBalances = cache(async (): Promise<Loaded<AccountSummary[]>> =>
  load({
    name: 'home.balances',
    real: async (ctx) => accounts.getBalances(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      if (scenario === 'demo') return f.demoAccounts;
      return scenario === 'empty' ? [] : f.accounts;
    },
  }),
);

export const loadCycleSpending = cache(async (): Promise<Loaded<SpendingReport>> =>
  load({
    name: 'home.spending',
    real: async (ctx) => planning.getSpending(ctx, { groupBy: 'category' }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.spendingEmpty : f.spending;
    },
  }),
);

/** Whether Home's failures collapse into one notice. Only a failing section waits for this. */
export const loadHomeHealth = cache(async (): Promise<HomeFailure> =>
  homeFailures(
    await Promise.all([loadSafeToSpend(), loadBalances(), loadCycleSpending(), loadGroupedQueue()]),
  ),
);

/** True when this section failed and the page-level notice speaks for it (render nothing). */
export async function hiddenByHomeNotice(result: Loaded<unknown>): Promise<boolean> {
  if (result.ok) return false; // a section that loaded never waits for the others
  const health = await loadHomeHealth();
  return health.collapse;
}

/**
 * Investment places' holdings, by place id (D-038), for Home and the account header. Undefined when
 * holdings cannot be read: those places then show their ledger figure and plain label.
 */
export const loadInvestments = cache(async (): Promise<ReadonlyMap<string, InvestmentView> | undefined> => {
  const holdings = await loadHoldings();
  return holdings.ok ? investmentViews(holdings.data) : undefined;
});
