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

/** Voiding cannot be undone from the UI, so it needs a second, deliberate tap. */
export function isDestructive(action: OptionAction): boolean {
  return action.type === 'void' || action.type === 'void_transaction';
}
