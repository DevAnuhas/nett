/** Pure presentation rules for a question card. */
import type { QuestionCard, QuestionProvenance } from '@nett/server/contracts.ts';

export const aiHint: Readonly<Record<QuestionProvenance, string | undefined>> = {
  rule: 'Your rule',
  confirmed: 'You confirmed this before',
  suggested: 'Suggested',
  none: undefined,
};

const DOES_NOT_ADD_UP = new Set(['never_posted', 'amount_mismatch', 'cancel_ambiguous']);

/** A short flag for questions that should not wait, or null. */
export function questionFlag(question: Pick<QuestionCard, 'kind' | 'urgent'>): string | null {
  if (DOES_NOT_ADD_UP.has(question.kind)) return 'Does not add up';
  if (question.kind === 'route_account') return 'Unknown account';
  if (question.urgent) return 'Large amount';
  return null;
}

export type PickerTab = 'category' | 'income' | 'person' | 'transfer' | 'void';

/** Money in is filed under an income source; money out under a category. */
export function pickerTabs(question: Pick<QuestionCard, 'amount' | 'transaction'>): PickerTab[] {
  const minor = question.transaction?.amount.minor ?? question.amount?.minor ?? 0;
  return [minor > 0 ? 'income' : 'category', 'person', 'transfer', 'void'];
}

export const PICKER_TAB_LABEL: Record<PickerTab, string> = {
  category: 'Category',
  income: 'Income',
  person: 'Person',
  transfer: 'Transfer',
  void: 'Didn’t happen',
};

/** What the rule will match on, for the "remember" label. */
export function ruleSubject(question: Pick<QuestionCard, 'transaction'>): string | null {
  const t = question.transaction;
  if (t === null) return null;
  return t.merchant ?? t.description;
}
