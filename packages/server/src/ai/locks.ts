/**
 * The one lock order every AI write takes (D-122), the engine's own: the payments (transaction rows,
 * id order), then their questions (id order), then memory facts (id order), then proposals (id
 * order). Confirm, Undo, Explain's write and Remember take them in this order; Answer takes only its
 * proposal; the memory-proposal refresh runs inside a write that already holds the payments; the
 * sweep skips what anyone holds. So no two of them can wait on each other in a circle.
 */
import type { Ctx } from '../db.ts';
import { loadQuestionRow, lockTransactions } from '../engine/question-rows.ts';
import type { QuestionDbRow } from '../engine/question-rows.ts';
import { EXPLAINABLE_KINDS, merchantIdentity } from './explain-subject.ts';

/** Locks these payments (transaction rows, id order): the first lock of every AI write. */
export async function lockPayments(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  await lockTransactions(ctx, transactionIds);
}

/** Locks the questions about these payments (`for update`, id order). The payments must be locked first. */
export async function lockQuestionsOf(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  if (transactionIds.length === 0) return;
  await ctx.tx`
    select id from nett.questions where transaction_id = any(${[...transactionIds]}::uuid[])
    order by id for update`;
}

/**
 * Locks the merchant's open payment questions in the engine's order: their payments, then the
 * questions. Returns the question ids Remember may refresh after it writes the merchant's fact.
 */
export async function lockMerchantQuestions(ctx: Ctx, merchantKey: string): Promise<string[]> {
  const rows = await ctx.tx<{ id: string; transaction_id: string; merchant: string }[]>`
    select q.id, q.transaction_id, t.merchant
    from nett.questions q join nett.transactions t on t.id = q.transaction_id
    where q.status = 'open' and q.kind = any(${[...EXPLAINABLE_KINDS]}::text[]) and t.merchant is not null`;
  const matching = rows.filter((r) => merchantIdentity(r.merchant)?.key === merchantKey);
  if (matching.length === 0) return [];
  await lockTransactions(
    ctx,
    matching.map((r) => r.transaction_id),
  );
  const locked = await ctx.tx<{ id: string }[]>`
    select id from nett.questions where id = any(${matching.map((r) => r.id)}::uuid[]) order by id for update`;
  return locked.map((q) => q.id);
}

/**
 * Confirm's locks before its proposals: the payments, then every question about them (Confirm
 * answers one and closes the repaid payments' own), and the question it answers, read under them.
 */
export async function lockSubjectQuestion(
  ctx: Ctx,
  input: { transactionIds: readonly string[]; questionId: string },
): Promise<QuestionDbRow | null> {
  await lockTransactions(ctx, input.transactionIds);
  await lockQuestionsOf(ctx, input.transactionIds);
  return loadQuestionRow(ctx, input.questionId, { lock: true });
}
