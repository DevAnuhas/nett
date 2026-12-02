/**
 * The engine's calls into modules other builders own (planning, platform). Each is routed through
 * here so a missing implementation degrades to a no-op instead of failing the user's request.
 */
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { enqueueNotification } from '../notify.ts';
import type { NotificationInput } from '../notify.ts';
import { applySavingsDecision, onTransactionsPosted } from '../planning.ts';

/**
 * Swallows only NettError('not_implemented') (a stub that has not landed yet); every other error,
 * including SQL errors from a real implementation, propagates and aborts the transaction.
 * TODO(orchestrator): remove once planning/platform land.
 */
async function tolerateStub<T>(call: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof NettError && error.code === 'not_implemented') return fallback;
    throw error;
  }
}

/** planning.onTransactionsPosted, same DB transaction (ARCHITECTURE.md §5.1 step 6). */
export async function afterPosted(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0) return;
  await tolerateStub(async () => {
    await onTransactionsPosted(ctx, ids);
    return true;
  }, false);
}

/** planning.applySavingsDecision for confirm_savings / skip_savings answers. */
export async function savingsDecision(
  ctx: Ctx,
  input: { cycleId: string; decision: 'confirm' | 'skip'; amountMinor?: number },
): Promise<{ transactionId: string | null }> {
  return tolerateStub(async () => applySavingsDecision(ctx, input), { transactionId: null });
}

/** notify.enqueueNotification (outbox row in the caller's transaction). */
export async function notify(ctx: Ctx, n: NotificationInput): Promise<boolean> {
  return tolerateStub(async () => {
    await enqueueNotification(ctx, n);
    return true;
  }, false);
}
