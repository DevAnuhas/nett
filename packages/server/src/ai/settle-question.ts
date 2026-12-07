/** Confirm's last step on the question (docs/ai.md §5.6 step 3). */
import type { Ctx } from '../db.ts';
import { closeQuestions } from '../questions-store.ts';
import type { Plan } from './confirm-write.ts';
import { asJson } from './proposals.ts';
import type { ProposalRow } from './proposals.ts';

/**
 * The question, settled by Confirm: answered by the actor with the proposal as its answer, the
 * repaid payments' own classify questions closed (`auto_resolved`), and the question's other open
 * proposals deleted (§5.6 step 3).
 */
export async function settleQuestion(
  ctx: Ctx,
  input: { questionId: string; proposal: Pick<ProposalRow, 'id' | 'version'>; plan: Plan },
): Promise<void> {
  const { questionId, proposal, plan } = input;
  await ctx.tx`
    update nett.questions set status = 'answered',
      answer = ${asJson(ctx, { proposalId: proposal.id, version: proposal.version })},
      answered_at = ${ctx.now}, answered_via = ${ctx.actor.type}
    where id = ${questionId}`;
  await closeQuestions(
    ctx,
    {
      transactionIds: plan.repayments.map((r) => r.transactionId),
      kinds: ['categorize', 'transfer_or_spend'],
    },
    'auto_resolved',
  );
  await ctx.tx`
    delete from nett.ai_proposals where question_id = ${questionId} and status = 'open' and id <> ${proposal.id}`;
}
