/** answerQuestion (ARCHITECTURE.md §6.2): apply the action, then "Save as a rule" and auto-resolve. */
import type { Ctx } from '../db.ts';
import type { AnswerQuestionInput, AnswerQuestionResult } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { chosen } from './answer-choice.ts';
import type { Choice } from './answer-choice.ts';
import { applyAction } from './answers.ts';
import { afterPosted, savingsPostingLocks } from './hooks.ts';
import { loadPlaces } from './places.ts';
import type { Places } from './places.ts';
import { lockQuestionForAnswer } from './question-rows.ts';
import type { QuestionDbRow } from './question-rows.ts';
import { ruleFromAnswer } from './rule-from-answer.ts';
import { jsonValue } from './rows.ts';

/** Marks questions answered with this answer, by the actor, now. */
export async function markAnswered(
  ctx: Ctx,
  questionIds: readonly string[],
  answer: AnswerQuestionInput['answer'],
): Promise<void> {
  if (questionIds.length === 0) return;
  await ctx.tx`
    update nett.questions set status = 'answered', answer = ${ctx.tx.json(jsonValue(answer))}, answered_at = ${ctx.now},
      answered_via = ${ctx.actor.type}
    where id = any(${[...questionIds]}::uuid[])`;
}

export interface Answered extends AnswerQuestionResult {
  /** Other transactions the saved rule filed. */
  filed: string[];
}

/**
 * The effect of answering one open (already locked) question: mark it answered, apply the action,
 * save the rule when asked (`sourceGroupKey` when the answer was for a whole group), and run the
 * posting hooks. Shared by answerQuestion and answerGroup, so a group member is answered exactly
 * like a single question.
 */
export async function answerRow(
  ctx: Ctx,
  places: Places,
  row: QuestionDbRow,
  given: { answer: AnswerQuestionInput['answer']; pick: Choice; sourceGroupKey?: string | null },
): Promise<Answered> {
  const { answer, pick } = given;
  await markAnswered(ctx, [row.id], answer);
  const applied = await applyAction(ctx, places, row, pick);
  const subject = row.transaction_id ?? applied.transactionId;
  const made =
    pick.rulable && pick.saveAsRule && subject !== null
      ? await ruleFromAnswer(ctx, places, {
          questionId: row.id,
          transactionId: subject,
          action: pick.action,
          sourceGroupKey: given.sourceGroupKey ?? null,
        })
      : null;
  const filed = made?.filed ?? [];
  await afterPosted(
    ctx,
    [applied.transactionId, ...filed].filter((id): id is string => id !== null),
  );
  return {
    questionId: row.id,
    transactionId: subject,
    rule: made ? { id: made.rule.id, summary: made.summary } : null,
    autoResolvedQuestionIds: made?.autoResolved ?? [],
    filed,
  };
}

export async function answerQuestionImpl(
  ctx: Ctx,
  input: AnswerQuestionInput,
): Promise<AnswerQuestionResult> {
  // Transaction first, then the question: the order every other writer of both uses. A savings
  // answer first takes the savings accounts' posting locks, which it will need to move the money.
  const row = await lockQuestionForAnswer(ctx, input.questionId, async (peek) => {
    if (peek.kind === 'savings_transfer') await savingsPostingLocks(ctx);
  });
  if (!row) throw new NettError('not_found', 'question not found');
  if (row.status !== 'open') {
    throw new NettError('conflict', `this question is already ${row.status.replace('_', ' ')}`);
  }
  const places = await loadPlaces(ctx);
  const { filed: _filed, ...result } = await answerRow(ctx, places, row, {
    answer: input.answer,
    pick: chosen(row, input.answer),
  });
  return result;
}
