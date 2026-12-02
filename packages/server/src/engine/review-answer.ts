/** answerQuestion (ARCHITECTURE.md §6.2): apply the action, then "Save as a rule" and auto-resolve. */
import type { OptionAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { AnswerQuestionInput, AnswerQuestionResult } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { applyAction, isClassifying } from './answers.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces } from './places.ts';
import { loadQuestionRow } from './question-rows.ts';
import { ruleFromAnswer } from './rule-from-answer.ts';
import { jsonValue } from './rows.ts';

/** The chosen action and whether "Save as a rule" applies to it. */
/** Questions whose classifying answers may become a rule (the rule's subject decides if one can). */
const RULE_KINDS: ReadonlySet<string> = new Set(['categorize', 'transfer_or_spend']);

function chosen(
  row: { kind: string; options: { id: string; action: OptionAction; rulable: boolean }[] },
  answer: AnswerQuestionInput['answer'],
): { action: OptionAction; rulable: boolean; saveAsRule: boolean; cashCountedMinor?: number } {
  if ('optionId' in answer) {
    const option = row.options.find((o) => o.id === answer.optionId);
    if (!option) throw new NettError('invalid_input', 'no such option');
    if (option.action.type === 'something_else') {
      throw new NettError('invalid_input', 'give a custom answer for "something else"');
    }
    return {
      // A question raised before the statement named the payee may offer no rule; the answer still can.
      action: option.action,
      rulable: option.rulable || (isClassifying(option.action) && RULE_KINDS.has(row.kind)),
      saveAsRule: answer.saveAsRule !== false,
      ...(answer.cashCountedMinor === undefined ? {} : { cashCountedMinor: answer.cashCountedMinor }),
    };
  }
  return {
    action: answer.custom,
    rulable: isClassifying(answer.custom) && RULE_KINDS.has(row.kind),
    saveAsRule: answer.saveAsRule !== false,
  };
}

export async function answerQuestionImpl(
  ctx: Ctx,
  input: AnswerQuestionInput,
): Promise<AnswerQuestionResult> {
  const row = await loadQuestionRow(ctx, input.questionId, { lock: true });
  if (!row) throw new NettError('not_found', 'question not found');
  if (row.status !== 'open') {
    throw new NettError('conflict', `this question is already ${row.status.replace('_', ' ')}`);
  }
  const pick = chosen(row, input.answer);
  await ctx.tx`
    update nett.questions set status = 'answered', answer = ${ctx.tx.json(jsonValue(input.answer))}, answered_at = ${ctx.now},
      answered_via = ${ctx.actor.type}
    where id = ${row.id}`;
  const places = await loadPlaces(ctx);
  const applied = await applyAction(ctx, places, row, pick);
  const subject = row.transaction_id ?? applied.transactionId;
  const made =
    pick.rulable && pick.saveAsRule && subject !== null
      ? await ruleFromAnswer(ctx, places, { questionId: row.id, transactionId: subject, action: pick.action })
      : null;
  const touched = [applied.transactionId, ...(made?.filed ?? [])].filter((id): id is string => id !== null);
  await afterPosted(ctx, touched);
  return {
    questionId: row.id,
    transactionId: subject,
    rule: made ? { id: made.rule.id, summary: made.summary } : null,
    autoResolvedQuestionIds: made?.autoResolved ?? [],
  };
}
