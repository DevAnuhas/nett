/** Owner: engine builder. Questions, answers, rules. ARCHITECTURE.md §6 */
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
import { notImplementedAsync } from './errors.ts';

export async function getReviewQueue(_ctx: Ctx, _opts?: { limit?: number }): Promise<QuestionCard[]> {
  return notImplementedAsync('getReviewQueue');
}
export async function getQuestion(_ctx: Ctx, _questionId: string): Promise<QuestionCard> {
  return notImplementedAsync('getQuestion');
}
export async function answerQuestion(_ctx: Ctx, _input: AnswerQuestionInput): Promise<AnswerQuestionResult> {
  return notImplementedAsync('answerQuestion');
}
export async function dismissQuestion(_ctx: Ctx, _questionId: string): Promise<void> {
  return notImplementedAsync('dismissQuestion');
}
export async function listRules(_ctx: Ctx): Promise<RuleView[]> {
  return notImplementedAsync('listRules');
}
export async function addRule(_ctx: Ctx, _input: AddRuleInput): Promise<RuleView> {
  return notImplementedAsync('addRule');
}
/** Deactivates the rule and sends every transaction it filed back to review (with a fresh question). */
export async function undoRule(_ctx: Ctx, _ruleId: string): Promise<UndoRuleResult> {
  return notImplementedAsync('undoRule');
}
/** Weekly 'How much cash do you have?' question (called by the scheduler). Idempotent per week. */
export async function raiseCashCheck(_ctx: Ctx): Promise<string | null> {
  return notImplementedAsync('raiseCashCheck');
}
/** Flags estimates past their posting window and other periodic checks. Idempotent. */
export async function runReviewSweep(_ctx: Ctx): Promise<{ flagged: number }> {
  return notImplementedAsync('runReviewSweep');
}

/**
 * Persists a question (dedupe by draft.dedupeKey among open questions; returns the existing id
 * on conflict) and enqueues an instant notification when draft.urgent. Used by every module that
 * needs to ask the user something (engine, planning, scheduler).
 */
export async function raiseQuestion(
  _ctx: Ctx,
  _draft: QuestionDraft,
  _opts?: { transactionId?: string | null },
): Promise<string> {
  return notImplementedAsync('raiseQuestion');
}
