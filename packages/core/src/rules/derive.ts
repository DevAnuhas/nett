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

/** What a rule from a subject matches on: its merchant (equals), else its description (contains). */
export interface SubjectPattern {
  field: 'merchant' | 'description';
  /** Normalised merchant, or the description with digits, dates and references stripped. */
  pattern: string;
}

/**
 * The one pattern function behind both deriveRule and questionGroupKey, so a rule derived from any
 * member of a question group matches every member. The merchant when it has three letters or more,
 * else the description without its volatile parts; null when no safe pattern remains.
 */
export function subjectPattern(subject: ClassifySubject): SubjectPattern | null {
  const { merchant } = subject;
  const byMerchant = merchant !== null && letterCount(merchant) >= MIN_LETTERS;
  const pattern = byMerchant ? normalizePattern(merchant) : stripVolatile(subject.description);
  if (letterCount(pattern) < MIN_LETTERS || pattern.length > PATTERN_MAX) return null;
  return { field: byMerchant ? 'merchant' : 'description', pattern };
}

/**
 * match_field = merchant when the subject has one (equals, any place: a transfer rule never applies
 * to the place it transfers to, see ruleMatches), else the description with digits, dates and
 * references stripped (contains, scoped to the subject's place); direction from the amount sign.
 * Null when no safe pattern remains or the action cannot be a rule on its own (tag).
 */
export function deriveRule(subject: ClassifySubject, action: RuleAction): RuleDraft | null {
  if (action.type === 'tag') return null;
  const found = subjectPattern(subject);
  if (found === null) return null;
  const byMerchant = found.field === 'merchant';
  return {
    accountId: byMerchant ? null : subject.accountId,
    matchField: found.field,
    matchOp: byMerchant ? 'equals' : 'contains',
    pattern: found.pattern,
    direction: subject.direction,
    action,
  };
}

/**
 * The key a "what was it?" question groups under: exactly the subject a rule derived from its
 * answer would match. Null when no safe pattern exists (the question stays single).
 *   merchant pattern:     `m:<direction>:<normalizePattern(merchant)>`
 *   description pattern:  `d:<direction>:<accountId>:<stripVolatile(description)>`
 */
export function questionGroupKey(subject: ClassifySubject): string | null {
  const found = subjectPattern(subject);
  if (found === null) return null;
  return found.field === 'merchant'
    ? `m:${subject.direction}:${found.pattern}`
    : `d:${subject.direction}:${subject.accountId ?? ''}:${found.pattern}`;
}
