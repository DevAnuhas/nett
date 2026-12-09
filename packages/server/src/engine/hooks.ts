/**
 * What runs after transactions are posted or change, in the same DB transaction: the question group
 * keys (§6, they follow the transactions' rule subjects), planning (ARCHITECTURE.md §5.1 step 6,
 * §5.8), and the payments' open memory proposals, rebuilt against the payments as they are now
 * (docs/ai.md §7: a pre-fill made on a write, never offered once stale). Errors propagate: a failing
 * hook rolls back the whole use-case transaction, so the ledger never records a posting planning did
 * not see.
 */
import { preselectTrustedCategories } from '../ai/category-preselection.ts';
import { enqueueCategoryJobs } from '../ai/category-queue.ts';
import { refreshMemoryProposals } from '../ai/memory-proposals.ts';
import type { Ctx } from '../db.ts';
import { applySavingsDecision, lockSavingsPostings, onTransactionsPosted } from '../planning.ts';
import { lockSettledAccounts } from './feed-holds.ts';
import { refreshGroupKeys } from './group-keys.ts';

export interface PostedOptions {
  /**
   * Bank feed postings and the SMS that join them: no instant alert (a payday's push, an urgent
   * question's push) and no AI job. Group keys, pay-cycle detection, memory proposals and the
   * deterministic category preselection still run.
   */
  quiet?: boolean;
}

/** Group keys, then planning.onTransactionsPosted, then memory proposals, once per distinct transaction. */
export async function afterPosted(
  ctx: Ctx,
  transactionIds: readonly string[],
  opts: PostedOptions = {},
): Promise<void> {
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0) return;
  const quiet = opts.quiet === true;
  await refreshGroupKeys(ctx, ids);
  await onTransactionsPosted(ctx, ids, { notify: !quiet });
  await refreshMemoryProposals(ctx, ids);
  await preselectTrustedCategories(ctx, ids);
  if (!quiet) await enqueueCategoryJobs(ctx, ids);
}

/**
 * The posting locks an answer to this question may need, from its unlocked read, taken before its
 * transaction's lock as SMS ingest and imports take theirs before their candidates (D-070): a
 * savings answer moves money on the plan's savings accounts; a question that names a duplicate
 * may move its payment's settled bank messages to the kept payment (D-134).
 */
export async function lockAnswerPostings(
  ctx: Ctx,
  peek: { kind: string; transaction_id: string | null; context: Record<string, unknown> },
): Promise<void> {
  if (peek.kind === 'savings_transfer') await lockSavingsPostings(ctx);
  if (peek.transaction_id !== null && typeof peek.context.duplicateOfTransactionId === 'string') {
    await lockSettledAccounts(ctx, peek.transaction_id);
  }
}

/** planning.applySavingsDecision for confirm_savings / skip_savings answers. */
export async function savingsDecision(
  ctx: Ctx,
  input: {
    cycleId: string;
    decision: 'confirm' | 'skip';
    amountMinor?: number;
    confirmNotDuplicate?: boolean;
  },
): Promise<{ transactionId: string | null }> {
  return applySavingsDecision(ctx, input);
}
