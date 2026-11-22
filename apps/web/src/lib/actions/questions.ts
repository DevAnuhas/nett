'use server';
/** Answering questions from Home and Questions. Validated with the MCP tool's schema (one shape). */
import { refresh } from 'next/cache';
import type { QuestionAnswer } from '@nett/core/types.ts';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { NettError, review } from '@nett/server';
import type { AnswerQuestionResult, UndoRuleResult } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { routeAnswerInput } from '@/lib/questions/answer-input';
import { uiError } from '@/lib/ui-error';
import { fixtureAnswer, fixtureAssetSale } from './fixture-answers';

const ALREADY_ANSWERED = {
  conflict: { title: 'Already answered', message: 'This question was answered somewhere else.' },
};

type CustomAnswer = Extract<QuestionAnswer, { custom: unknown }>['custom'];

function toAnswer(
  optionId: string | undefined,
  custom: CustomAnswer | undefined,
  cashCountedMinor: number | undefined,
  saveAsRule: boolean | undefined,
): QuestionAnswer | null {
  if (optionId !== undefined) return { optionId, saveAsRule, cashCountedMinor };
  if (custom !== undefined) return { custom, saveAsRule };
  return null;
}

/**
 * ADAPTER, remove at merge: "Sold something" before the engine's asset_sale answer lands. Same
 * audited path as every answer; the real side says "not ready yet" calmly instead of guessing.
 */
async function answerAssetSale(questionId: string): Promise<ActionResult<AnswerQuestionResult>> {
  const result = await mutate({
    action: 'answer_question',
    real: async () => {
      throw new NettError('not_implemented', 'asset_sale answers arrive with the engine change');
    },
    fixture: async () => fixtureAssetSale(questionId),
    target: () => ({ type: 'question', id: questionId }),
    detail: { kind: 'custom:asset_sale' },
    overrides: ALREADY_ANSWERED,
  });
  if (result.ok) refresh();
  return result;
}

export async function answerQuestionAction(input: unknown): Promise<ActionResult<AnswerQuestionResult>> {
  const routed = routeAnswerInput(input);
  if (routed.kind === 'invalid') return { ok: false, error: uiError('invalid_input') };
  if (routed.kind === 'asset_sale') return answerAssetSale(routed.questionId);
  const { questionId, optionId, custom, cashCountedMinor, saveAsRule } = routed.input;
  const answer = toAnswer(optionId, custom, cashCountedMinor, saveAsRule);
  if (answer === null) return { ok: false, error: uiError('invalid_input') };

  const result = await mutate({
    action: 'answer_question',
    real: async (ctx) => review.answerQuestion(ctx, { questionId, answer }),
    fixture: async () => fixtureAnswer(questionId, answer),
    target: () => ({ type: 'question', id: questionId }),
    detail: { kind: optionId === undefined ? `custom:${custom?.type ?? ''}` : 'option' },
    overrides: ALREADY_ANSWERED,
  });
  if (result.ok) refresh();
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
