/**
 * Confirm (docs/ai.md §5.6, D-122): writes exactly the drafts the preview showed, in one transaction.
 *
 * 1. Lock the question's proposals (id order) and read this one. A confirmed proposal returns its
 *    stored result at once, before any version, fingerprint or question check: a retry after a lost
 *    answer is safe whatever happened since. Then: undone refuses, expired is not found, a pending
 *    follow-up refuses, and a `version` other than the proposal's refuses `moved_on`.
 * 2. Lock the payments (id order), then the question. A question no longer open, or a subject
 *    fingerprint that moved since the preview, refuses `stale`.
 * 3. Write the drafts (confirm-write.ts). Answer the question (`answered_via` the actor, the proposal
 *    as its answer), close the repaid payments' open classify questions, and delete the question's
 *    other open proposals. No rule is saved: a remembered split pre-fills, it never files by itself.
 * 4. Store the result, what Undo restores, and each entry's state after Confirm (entry-states.ts).
 */
import type { ConfirmProposalInput, ConfirmResult } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { afterPosted } from '../engine/hooks.ts';
import { loadPlaces } from '../engine/places.ts';
import { loadQuestionRow, lockTransactions } from '../engine/question-rows.ts';
import { changedIds, planOf, writePlan } from './confirm-write.ts';
import { settleQuestion } from './settle-question.ts';
import { confirmedFingerprint } from './entry-states.ts';
import {
  asJson,
  expired,
  isExpired,
  lockQuestionProposals,
  proposalNotFound,
  refused,
  requireVersion,
  staleFor,
} from './proposals.ts';
import { currentFingerprint } from './subject.ts';

/** Confirm: idempotent, so a retry returns the first result. */
export async function confirmProposal(ctx: Ctx, input: ConfirmProposalInput): Promise<ConfirmResult> {
  const row = await lockQuestionProposals(ctx, input.proposalId);
  if (row === null) throw proposalNotFound();
  if (row.status === 'confirmed') {
    if (row.confirm_result === null) throw new Error('a confirmed proposal without its result');
    return row.confirm_result;
  }
  if (row.status === 'undone') throw refused('undone');
  if (isExpired(row, ctx.now)) throw expired();
  if (row.follow_up !== null) throw refused('follow_up_pending');
  const version = input.version === undefined ? undefined : requireVersion(input.version);
  if (version !== undefined && version !== row.version) throw refused('moved_on');
  const plan = planOf(row.drafts);
  await lockTransactions(ctx, changedIds(plan));
  const question = await loadQuestionRow(ctx, row.question_id, { lock: true });
  if (question?.status !== 'open') throw staleFor(row.source);
  if ((await currentFingerprint(ctx, row.drafts)) !== row.subject_fingerprint) throw staleFor(row.source);

  const places = await loadPlaces(ctx);
  const written = await writePlan(ctx, places, { plan, questionId: question.id });
  await settleQuestion(ctx, { questionId: question.id, proposal: row, plan });
  await afterPosted(ctx, [...changedIds(plan), ...written.cashIds]);

  const result: ConfirmResult = {
    proposalId: row.id,
    created: [
      ...written.peopleIds.map((id) => ({ kind: 'new_person' as const, id })),
      ...written.cashIds.map((id) => ({ kind: 'cash' as const, id })),
    ],
    changed: [
      { kind: 'payment', transactionId: plan.payment.transactionId },
      ...plan.repayments.map((r) => ({ kind: 'repayment' as const, transactionId: r.transactionId })),
    ],
    undo: { proposalId: row.id, version: row.version },
  };
  const after = await confirmedFingerprint(ctx, { changed: changedIds(plan), created: written.cashIds });
  await ctx.tx`
    update nett.ai_proposals set status = 'confirmed', confirmed_at = ${ctx.now}, updated_at = ${ctx.now},
      confirm_result = ${asJson(ctx, result)}, before_state = ${asJson(ctx, written.before)},
      confirmed_fingerprint = ${asJson(ctx, after)}
    where id = ${row.id}`;
  return result;
}
