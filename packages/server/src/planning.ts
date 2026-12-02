/** Owner: planning builder. Payday cycles, savings proposal, Safe to spend, caps, spending, plan. ARCHITECTURE.md §5.8 */
import type { Ctx } from './db.ts';
import type { PlanView, SafeToSpend, SetPlanInput, SpendingQuery, SpendingReport } from './contracts.ts';
import { notImplementedAsync } from './errors.ts';

export async function getSafeToSpend(_ctx: Ctx): Promise<SafeToSpend> {
  return notImplementedAsync('getSafeToSpend');
}
export async function getSpending(_ctx: Ctx, _q: SpendingQuery): Promise<SpendingReport> {
  return notImplementedAsync('getSpending');
}
export async function getPlan(_ctx: Ctx): Promise<PlanView> {
  return notImplementedAsync('getPlan');
}
/** One entry point for every plan section (also the MCP set_plan tool). */
export async function setPlan(_ctx: Ctx, _input: SetPlanInput): Promise<PlanView> {
  return notImplementedAsync('setPlan');
}
/**
 * Hook: called by the engine (same DB transaction) after it creates or changes transactions.
 * Detects income landing -> opens a new pay cycle and proposes the savings transfer
 * (savings_transfer question). Must be idempotent and cheap.
 */
export async function onTransactionsPosted(_ctx: Ctx, _transactionIds: string[]): Promise<void> {
  return notImplementedAsync('onTransactionsPosted');
}

/**
 * Applies a payday savings decision (from answering a savings_transfer question, or set_plan
 * savings_decision). confirm: creates the estimated own-account transfer and marks the cycle
 * confirmed. skip: marks it skipped. Idempotent per cycle.
 */
export async function applySavingsDecision(
  _ctx: Ctx,
  _input: { cycleId: string; decision: 'confirm' | 'skip'; amountMinor?: number },
): Promise<{ transactionId: string | null }> {
  return notImplementedAsync('applySavingsDecision');
}
