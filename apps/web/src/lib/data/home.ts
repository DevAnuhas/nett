/** Home screen data. Each piece loads on its own so sections stream and fail independently. */
import 'server-only';
import { accounts, planning } from '@nett/server';
import type { AccountSummary, SafeToSpend, SpendingReport } from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';

export async function loadSafeToSpend(): Promise<Loaded<SafeToSpend>> {
  return load({
    name: 'home.safeToSpend',
    real: async (ctx) => planning.getSafeToSpend(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.safeToSpendEmpty : f.safeToSpend;
    },
  });
}

export async function loadBalances(): Promise<Loaded<AccountSummary[]>> {
  return load({
    name: 'home.balances',
    real: async (ctx) => accounts.getBalances(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.accounts;
    },
  });
}

export async function loadCycleSpending(): Promise<Loaded<SpendingReport>> {
  return load({
    name: 'home.spending',
    real: async (ctx) => planning.getSpending(ctx, { groupBy: 'category' }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.spendingEmpty : f.spending;
    },
  });
}
