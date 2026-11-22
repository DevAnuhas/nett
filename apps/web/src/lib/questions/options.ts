/** Helpers over QuestionOption lists (contract: best guess first, plus one something_else). */
import type { OptionAction, QuestionOption } from '@nett/core/types.ts';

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
