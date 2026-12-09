/**
 * The review queue and question groups (contracts-5 §A, ARCHITECTURE.md §6.4). review.ts exports
 * these under their pinned names.
 */
import type { Ctx } from './db.ts';
import type { AnswerGroupInput, AnswerGroupResult, QuestionCard, ReviewQueue } from './contracts.ts';
import { listHeldBankMessages } from './engine/feed-holds.ts';
import { refreshAllGroupKeys } from './engine/group-keys.ts';
import { answerGroupImpl } from './engine/review-group.ts';
import { openQuestionCards, reviewQueue } from './engine/review-queue.ts';

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? 50, 1), 200);
}

/**
 * Groups of two or more (one answer files each, largest total first), then every other open
 * question in the usual order, and progress through the backlog. `limit` caps groups and singles
 * together, groups first. Bank messages held over a possible bank feed duplicate follow, only
 * when there are any (D-128), so a queue without them keeps its exact shape.
 */
export async function getReviewQueue(ctx: Ctx, opts?: { limit?: number }): Promise<ReviewQueue> {
  const queue = await reviewQueue(ctx, clampLimit(opts?.limit));
  const heldMessages = await listHeldBankMessages(ctx);
  return heldMessages.length === 0 ? queue : { ...queue, heldMessages };
}

/** Every open question one by one, urgent first then oldest (today's Questions screen). */
export async function listOpenQuestions(ctx: Ctx, opts?: { limit?: number }): Promise<QuestionCard[]> {
  return openQuestionCards(ctx, clampLimit(opts?.limit));
}

/**
 * Answers every open question of a group at once and saves the rule. Atomic; `undoRule` on the
 * rule sends every member back to review. invalid_input when the answer cannot become a rule or
 * fewer than two members are open; not_found when none is.
 */
export async function answerGroup(ctx: Ctx, input: AnswerGroupInput): Promise<AnswerGroupResult> {
  return answerGroupImpl(ctx, input);
}

/** Keys the user's open questions into groups (the one-off backfill after deploy). Idempotent. */
export async function refreshQuestionGroups(ctx: Ctx): Promise<{ rekeyed: number }> {
  return { rekeyed: await refreshAllGroupKeys(ctx) };
}
