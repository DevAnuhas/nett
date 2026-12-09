/** Which action an answer chooses, and whether "Save as a rule" applies to it (§6.2). */
import type { OptionAction } from '@nett/core/types.ts';
import type { AnswerGroupInput, AnswerQuestionInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { isClassifying } from './answers.ts';
import { CLASSIFY_KINDS } from './rules.ts';

/** Questions whose classifying answers may become a rule (the rule's subject decides if one can). */
const RULE_KINDS: ReadonlySet<string> = new Set(CLASSIFY_KINDS);

export interface Choice {
  action: OptionAction;
  rulable: boolean;
  saveAsRule: boolean;
  cashCountedMinor?: number;
  confirmNotDuplicate?: boolean;
}

export function chosen(
  row: { kind: string; options: { id: string; action: OptionAction; rulable: boolean }[] },
  answer: AnswerQuestionInput['answer'],
): Choice {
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
      ...(answer.confirmNotDuplicate === true ? { confirmNotDuplicate: true } : {}),
    };
  }
  return {
    action: answer.custom,
    rulable: isClassifying(answer.custom) && RULE_KINDS.has(row.kind),
    saveAsRule: answer.saveAsRule !== false,
  };
}

/**
 * The question an answer's option belongs to. Option ids are positions in one question's list
 * ('a'..'d'), and a newer payment (or a moved ranking) can put another answer at that position in
 * the newest member's list. So an option answer names the question it was read from, and it counts
 * only while that question is still an open member of the group. A custom answer needs none.
 */
export function optionSource<Row extends { id: string }>(
  members: readonly Row[],
  input: Pick<AnswerGroupInput, 'answer' | 'questionId'>,
): Row | undefined {
  if (!('optionId' in input.answer)) return members[0];
  if (input.questionId === undefined) {
    throw new NettError(
      'invalid_input',
      "an option answer needs questionId: the group's representativeQuestionId it was read from",
    );
  }
  const seen = members.find((m) => m.id === input.questionId);
  if (seen === undefined) {
    throw new NettError('invalid_input', 'this group has changed: read the review queue again');
  }
  return seen;
}
