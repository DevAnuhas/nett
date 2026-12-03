/** Which action an answer chooses, and whether "Save as a rule" applies to it (§6.2). */
import type { OptionAction } from '@nett/core/types.ts';
import type { AnswerQuestionInput } from '../contracts.ts';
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
    };
  }
  return {
    action: answer.custom,
    rulable: isClassifying(answer.custom) && RULE_KINDS.has(row.kind),
    saveAsRule: answer.saveAsRule !== false,
  };
}
