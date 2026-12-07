/** Helpers over QuestionOption lists (contract: best guess first, plus one something_else). */
import type { OptionAction, QuestionOption } from '@nett/core/types.ts';
import type { QuestionCard, QuestionGroup, RememberedSplitProposal } from '@nett/server/contracts.ts';
import { pickerTabs, ruleSubject } from './card';
import type { PickerTab } from './card';

export { PICKER_TAB_LABEL } from './card';
export type { PickerTab } from './card';

export interface SplitOptions {
  choices: QuestionOption[];
  other: QuestionOption | null;
}

export function splitOptions(options: readonly QuestionOption[]): SplitOptions {
  const choices = options.filter((o) => o.action.type !== 'something_else');
  const other = options.find((o) => o.action.type === 'something_else') ?? null;
  return { choices, other };
}

/** A cash count is answered with an amount in its own form, never by a tap or a number key. */
export function isCashCount(action: OptionAction): boolean {
  return action.type === 'cash_count';
}

/** Choices answerable with one tap or key: none on a cash-count card, which shows a form instead. */
export function tappableChoices(options: readonly QuestionOption[]): QuestionOption[] {
  const { choices } = splitOptions(options);
  return choices.some((c) => isCashCount(c.action)) ? [] : choices;
}

/** Voiding cannot be undone from the UI, so it needs a second, deliberate tap. */
export function isDestructive(action: OptionAction): boolean {
  return action.type === 'void' || action.type === 'void_transaction';
}

// What "Something else" files: one question (anywhere, voided too, remembered if you like) or a
// whole group (contracts §A: only answers a rule can follow, and the rule is always saved).

export interface PickerTarget {
  /** The sheet's description. */
  prompt: string;
  tabs: PickerTab[];
  /** What a rule would match ("Remember for …"); null when no rule can follow. */
  subject: string | null;
  /** A group answer always saves its rule: no "remember" choice, no voiding, no asset sale. */
  alwaysRule: boolean;
  ai?: { questionId: string; remembered: RememberedSplitProposal | null };
}

export function questionTarget(
  question: Pick<QuestionCard, 'prompt' | 'amount' | 'transaction'> &
    Partial<Pick<QuestionCard, 'id' | 'kind' | 'proposal'>>,
): PickerTarget {
  return {
    prompt: question.prompt,
    tabs: pickerTabs(question),
    subject: ruleSubject(question),
    alwaysRule: false,
    ...((question.kind === 'categorize' || question.kind === 'transfer_or_spend') &&
    question.id !== undefined &&
    (question.transaction?.amount.minor ?? question.amount?.minor ?? 0) < 0
      ? { ai: { questionId: question.id, remembered: question.proposal ?? null } }
      : {}),
  };
}

/** Money in: the sample says so, or else an option files it as income. */
function isIncoming(group: Pick<QuestionGroup, 'sample' | 'options'>): boolean {
  const [first] = group.sample;
  if (first !== undefined) return first.amount.minor > 0;
  return group.options.some((o) => o.action.type === 'income');
}

export function groupTarget(group: QuestionGroup): PickerTarget {
  return {
    prompt: `${group.label}, ${group.count} times. What is it?`,
    tabs: [isIncoming(group) ? 'income' : 'category', 'person', 'transfer'],
    subject: group.label,
    alwaysRule: true,
  };
}
