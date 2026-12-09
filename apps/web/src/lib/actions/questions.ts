'use server';
/** Answering questions from Home and Questions. Validated with the MCP tool's schema (one shape). */
import { refresh } from 'next/cache';
import type { QuestionAnswer } from '@nett/core/types.ts';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { review } from '@nett/server';
import type { AnswerGroupResult, AnswerQuestionResult, UndoRuleResult } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { routeAnswerInput } from '@/lib/questions/answer-input';
import { explainRefusal, uiError } from '@/lib/ui-error';
import { fixtureAnswer, fixtureGroupAnswer } from './fixture-answers';

const ALREADY_ANSWERED = {
  conflict: { title: 'Already answered', message: 'This question was answered somewhere else.' },
};

type CustomAnswer = Extract<QuestionAnswer, { custom: unknown }>['custom'];

function toAnswer(input: {
  optionId?: string;
  custom?: CustomAnswer;
  cashCountedMinor?: number;
  saveAsRule?: boolean;
  confirmNotDuplicate?: boolean;
}): QuestionAnswer | null {
  const { optionId, custom, cashCountedMinor, saveAsRule, confirmNotDuplicate } = input;
  if (optionId !== undefined) return { optionId, saveAsRule, cashCountedMinor, confirmNotDuplicate };
  if (custom !== undefined) return { custom, saveAsRule };
  return null;
}

export async function answerQuestionAction(input: unknown): Promise<ActionResult<AnswerQuestionResult>> {
  const routed = routeAnswerInput(input);
  if (routed.kind === 'invalid') return { ok: false, error: uiError('invalid_input') };
  const { questionId, optionId, custom } = routed.input;
  const answer = toAnswer(routed.input);
  if (answer === null) return { ok: false, error: uiError('invalid_input') };

  const result = await mutate({
    action: 'answer_question',
    real: async (ctx) => review.answerQuestion(ctx, { questionId, answer }),
    fixture: async () => fixtureAnswer(questionId, answer),
    target: () => ({ type: 'question', id: questionId }),
    detail: { kind: optionId === undefined ? `custom:${custom?.type ?? ''}` : 'option' },
    overrides: ALREADY_ANSWERED,
    // Confirming savings the bank feed may already have moved.
    explain: explainRefusal('bank_feed_duplicate', 'Not moved'),
  });
  if (result.ok) refresh();
  return result;
}

const GROUP_CHANGED = {
  invalid_input: {
    title: 'These questions changed',
    message: 'Some were answered elsewhere. The list is up to date again; answer what is left.',
  },
  not_found: { title: 'Already answered', message: 'These questions were answered somewhere else.' },
};

/**
 * One answer for every open question of a group (contracts §A): validated with the MCP tool's
 * schema (resolve_group), and always saved as a rule. A group that changed since the list was read
 * (answered elsewhere, or split) is refused calmly: the refresh shows what is left.
 */
export async function answerGroupAction(input: unknown): Promise<ActionResult<AnswerGroupResult>> {
  const parsed = inputSchemas.resolve_group.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { groupKey, optionId, custom } = parsed.data;
  const answer: QuestionAnswer = custom === undefined ? { optionId: optionId ?? '' } : { custom };
  const result = await mutate({
    action: 'answer_group',
    real: async (ctx) => review.answerGroup(ctx, { groupKey, answer }),
    fixture: async () => fixtureGroupAnswer(groupKey, answer),
    target: (r) => ({ type: 'rule', id: r.rule.id }),
    detail: { kind: custom === undefined ? 'option' : `custom:${custom.type}` },
    overrides: GROUP_CHANGED,
  });
  refresh();
  return result;
}

export async function undoRuleAction(ruleId: unknown): Promise<ActionResult<UndoRuleResult>> {
  const parsed = inputSchemas.undo_rule.safeParse({ ruleId });
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'undo_rule',
    real: async (ctx) => review.undoRule(ctx, parsed.data.ruleId),
    fixture: () => ({ ruleId: parsed.data.ruleId, revertedTransactionIds: [] }),
    target: (r) => ({ type: 'rule', id: r.ruleId }),
  });
  if (result.ok) refresh();
  return result;
}
