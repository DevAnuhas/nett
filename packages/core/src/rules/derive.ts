/** Rule creation from an answered question (ARCHITECTURE.md §6.3). */
import type { Rule, RuleAction } from '../types.ts';
import type { ClassifySubject } from './match.ts';
import { letterCount, normalizePattern, stripVolatile } from './text.ts';

export type RuleDraft = Pick<
  Rule,
  'accountId' | 'matchField' | 'matchOp' | 'pattern' | 'direction' | 'action'
>;

/** nett.rules.pattern length bounds (check constraint). */
const PATTERN_MAX = 120;
/** A derived pattern needs at least this many letters, so it cannot match almost anything. */
const MIN_LETTERS = 3;

/**
 * match_field = merchant when the subject has one (equals), else the description with digits,
 * dates and references stripped (contains); account scope for transfers and bare-name
 * descriptions; direction from the amount sign. Null when no safe pattern remains or the action
 * cannot be a rule on its own (tag).
 */
export function deriveRule(subject: ClassifySubject, action: RuleAction): RuleDraft | null {
  if (action.type === 'tag') return null;
  const byMerchant = subject.merchant !== null && letterCount(subject.merchant) >= MIN_LETTERS;
  const pattern =
    byMerchant && subject.merchant !== null
      ? normalizePattern(subject.merchant)
      : stripVolatile(subject.description);
  if (letterCount(pattern) < MIN_LETTERS || pattern.length > PATTERN_MAX) return null;
  const scoped = action.type === 'transfer' || !byMerchant;
  return {
    accountId: scoped ? subject.accountId : null,
    matchField: byMerchant ? 'merchant' : 'description',
    matchOp: byMerchant ? 'equals' : 'contains',
    pattern,
    direction: subject.direction,
    action,
  };
}
