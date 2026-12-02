/** Owner: planning builder. Goals and holdings read models (writes go through planning.setPlan). */
import type { Ctx } from './db.ts';
import type { GoalView, HoldingView } from './contracts.ts';
import { notImplementedAsync } from './errors.ts';

export async function getGoals(_ctx: Ctx): Promise<GoalView[]> {
  return notImplementedAsync('getGoals');
}
export async function getHoldings(_ctx: Ctx): Promise<HoldingView[]> {
  return notImplementedAsync('getHoldings');
}
