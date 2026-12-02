/** Dev fixture mode: what review.answerQuestion would return for a fixture question. */
import 'server-only';
import type { QuestionAnswer } from '@nett/core/types.ts';
import { NettError } from '@nett/server';
import type { AnswerQuestionResult } from '@nett/server/contracts.ts';

const FIXTURE_RULE_ID = '0b3f1c2e-000a-4000-8000-000000000099';

export async function fixtureAnswer(
  questionId: string,
  answer: QuestionAnswer,
): Promise<AnswerQuestionResult> {
  const { pickerData, questions } = await import('@/dev/fixtures');
  const question = questions.find((q) => q.id === questionId);
  if (question === undefined) throw new NettError('not_found', 'no such fixture question');
  const subject = question.transaction?.merchant ?? question.transaction?.description ?? 'this';
  let rulable = false;
  let label = '';
  if ('optionId' in answer) {
    const option = question.options.find((o) => o.id === answer.optionId);
    if (option === undefined) throw new NettError('invalid_input', 'no such option');
    ({ rulable, label } = option);
  } else {
    const { custom } = answer;
    rulable = custom.type !== 'void';
    const places = [
      ...pickerData.categories,
      ...pickerData.people,
      ...pickerData.accounts,
      ...pickerData.incomeSources,
    ];
    const id = Object.values(custom).find((v) => typeof v === 'string' && places.some((p) => p.id === v));
    label = places.find((p) => p.id === id)?.name ?? 'your choice';
  }
  const saved = rulable && answer.saveAsRule !== false;
  return {
    questionId,
    transactionId: question.transaction?.id ?? null,
    rule: saved ? { id: FIXTURE_RULE_ID, summary: `${subject} → ${label}` } : null,
    autoResolvedQuestionIds: [],
  };
}

/** ADAPTER, remove at merge: a fixture "Sold something" answer (one-off, never a rule). */
export async function fixtureAssetSale(questionId: string): Promise<AnswerQuestionResult> {
  const { questions } = await import('@/dev/fixtures');
  const question = questions.find((q) => q.id === questionId);
  if (question === undefined) throw new NettError('not_found', 'no such fixture question');
  return {
    questionId,
    transactionId: question.transaction?.id ?? null,
    rule: null,
    autoResolvedQuestionIds: [],
  };
}
