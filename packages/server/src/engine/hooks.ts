/**
 * The engine's calls into planning (ARCHITECTURE.md §5.1 step 6, §5.8). Errors propagate: a failing
 * hook rolls back the whole use-case transaction, so the ledger never records a posting planning
 * did not see.
 */
import type { Ctx } from '../db.ts';
import { applySavingsDecision, onTransactionsPosted } from '../planning.ts';

/** planning.onTransactionsPosted, same DB transaction, once per distinct transaction. */
export async function afterPosted(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0) return;
  await onTransactionsPosted(ctx, ids);
}

/** planning.applySavingsDecision for confirm_savings / skip_savings answers. */
export async function savingsDecision(
  ctx: Ctx,
  input: { cycleId: string; decision: 'confirm' | 'skip'; amountMinor?: number },
): Promise<{ transactionId: string | null }> {
  return applySavingsDecision(ctx, input);
}
