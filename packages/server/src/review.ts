/** Owner: engine builder. Questions, answers, rules. ARCHITECTURE.md §6 */
import { cashCountQuestion } from '@nett/core/questions/index.ts';
import { normalizePattern } from '@nett/core/rules/index.ts';
import { dateInZone, isoWeekKey } from '@nett/core/ledger/dates.ts';
import type { QuestionDraft } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import type {
  AddRuleInput,
  AnswerQuestionInput,
  AnswerQuestionResult,
  QuestionCard,
  RuleView,
  UndoRuleResult,
} from './contracts.ts';
import { NettError } from './errors.ts';
import { review } from './engine/review-kit.ts';
import { answerQuestionImpl } from './engine/review-answer.ts';
import { addRuleImpl, listRulesImpl, undoRuleImpl } from './engine/review-rules.ts';

export async function getReviewQueue(ctx: Ctx, opts?: { limit?: number }): Promise<QuestionCard[]> {
  return review.queue(ctx, Math.min(Math.max(opts?.limit ?? 50, 1), 200));
}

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

export async function addRule(ctx: Ctx, input: AddRuleInput): Promise<RuleView> {
  const pattern = normalizePattern(input.pattern);
  if (pattern.length < 2 || pattern.length > 120) {
    throw new NettError('invalid_input', 'the pattern must be 2-120 characters');
  }
  return addRuleImpl(ctx, { ...input, pattern });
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
  return review.raise(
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

/**
 * Persists a question (dedupe by draft.dedupeKey among open questions; returns the existing id
 * on conflict) and enqueues an instant notification when draft.urgent. Used by every module that
 * needs to ask the user something (engine, planning, scheduler).
 */
export async function raiseQuestion(
  ctx: Ctx,
  draft: QuestionDraft,
  opts?: { transactionId?: string | null },
): Promise<string> {
  return review.raise(ctx, draft, opts?.transactionId ?? null);
}

/** Closes open questions with this dedupe key (e.g. planning's savings question once settled elsewhere). */
export async function resolveQuestionsByKey(
  ctx: Ctx,
  dedupeKey: string,
  status: 'auto_resolved' | 'dismissed',
): Promise<number> {
  return review.resolveByKey(ctx, dedupeKey, status);
}
