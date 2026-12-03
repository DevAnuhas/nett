/** Owner: engine builder. Questions, answers, rules. ARCHITECTURE.md §6 */
import { cashCountQuestion } from '@nett/core/questions/index.ts';
import { dateInZone, isoWeekKey } from '@nett/core/ledger/dates.ts';
import type { Ctx } from './db.ts';
import type {
  AddRuleInput,
  AnswerQuestionInput,
  AnswerQuestionResult,
  QuestionCard,
  RuleView,
  UndoRuleResult,
} from './contracts.ts';
import { review } from './engine/review-kit.ts';
import { answerQuestionImpl } from './engine/review-answer.ts';
import { addRuleImpl, listRulesImpl, undoRuleImpl } from './engine/review-rules.ts';
import { raiseQuestion } from './questions-store.ts';

/**
 * Question persistence lives in the leaf questions-store.ts (planning and the scheduler use it
 * without importing the engine); these are the pinned names.
 */
export { raiseQuestion, resolveQuestionsByKey } from './questions-store.ts';

/** The queue, question groups and the one-by-one list (contracts-5 §A) live in review-queue.ts. */
export { answerGroup, getReviewQueue, listOpenQuestions, refreshQuestionGroups } from './review-queue.ts';

export async function getQuestion(ctx: Ctx, questionId: string): Promise<QuestionCard> {
  return review.card(ctx, questionId);
}

export async function answerQuestion(ctx: Ctx, input: AnswerQuestionInput): Promise<AnswerQuestionResult> {
  return answerQuestionImpl(ctx, input);
}

export async function dismissQuestion(ctx: Ctx, questionId: string): Promise<void> {
  await review.dismiss(ctx, questionId);
}

export async function listRules(ctx: Ctx): Promise<RuleView[]> {
  return listRulesImpl(ctx);
}

/** Saves a rule typed by hand (the pattern is normalised; 2-120 characters). */
export async function addRule(ctx: Ctx, input: AddRuleInput): Promise<RuleView> {
  return addRuleImpl(ctx, input);
}

/** Deactivates the rule and sends every transaction it filed back to review (with a fresh question). */
export async function undoRule(ctx: Ctx, ruleId: string): Promise<UndoRuleResult> {
  return undoRuleImpl(ctx, ruleId);
}

/** Weekly 'How much cash do you have?' question (called by the scheduler). Idempotent per week. */
export async function raiseCashCheck(ctx: Ctx): Promise<string | null> {
  const { places, profile } = await review.setup(ctx);
  const week = isoWeekKey(dateInZone(ctx.now, profile.timeZone));
  const key = `cash_count:${week}`;
  const existing = await review.questionByKey(ctx, key);
  if (existing) return existing.status === 'open' ? existing.id : null;
  await ctx.tx`update nett.questions set status = 'superseded' where kind = 'cash_count' and status = 'open'`;
  const cash = places.role('cash_wallet');
  const expected = await review.cashExpected(ctx, cash);
  return raiseQuestion(
    ctx,
    cashCountQuestion({
      env: { thresholdMajor: profile.thresholdMajor },
      expected,
      accountId: cash.id,
      weekKey: week,
    }),
  );
}

/** Flags estimates past their posting window and other periodic checks. Idempotent. */
export async function runReviewSweep(ctx: Ctx): Promise<{ flagged: number }> {
  return review.sweep(ctx);
}
