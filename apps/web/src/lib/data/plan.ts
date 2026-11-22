/** The plan, goals and holdings. */
import 'server-only';
import { goals, planning } from '@nett/server';
import type {
  GoalView,
  HoldingView,
  PlanView,
  SpendingQuery,
  SpendingReport,
} from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';

export async function loadPlan(): Promise<Loaded<PlanView>> {
  return load({
    name: 'plan.get',
    real: async (ctx) => planning.getPlan(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.planEmpty : f.plan;
    },
  });
}

export async function loadGoals(): Promise<Loaded<GoalView[]>> {
  return load({
    name: 'plan.goals',
    real: async (ctx) => goals.getGoals(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.goals;
    },
  });
}

export async function loadHoldings(): Promise<Loaded<HoldingView[]>> {
  return load({
    name: 'plan.holdings',
    real: async (ctx) => goals.getHoldings(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.holdings;
    },
  });
}

export async function loadSpending(query: SpendingQuery): Promise<Loaded<SpendingReport>> {
  return load({
    name: 'spending.get',
    real: async (ctx) => planning.getSpending(ctx, query),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      if (scenario === 'empty') return f.spendingEmpty;
      const base = { ...f.spending, from: query.from ?? f.spending.from, to: query.to ?? f.spending.to };
      return f.spendingBy(query.groupBy === 'day' ? 'category' : (query.groupBy ?? 'category'), base);
    },
  });
}
