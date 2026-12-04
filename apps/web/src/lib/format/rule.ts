/** Plain words for a rule's track record. Pure. */
import type { RuleView } from '@nett/server/contracts.ts';
import { formatShortDate } from './dates';

const VIA: Record<RuleView['createdVia'], string> = {
  answer: 'From your answer',
  agent: 'Added by your agent',
  manual: 'Written by you',
  seed: 'Part of the demo',
};

export function ruleUsage(rule: Pick<RuleView, 'hitCount' | 'lastHitAt'>, today: string): string {
  if (rule.hitCount === 0 || rule.lastHitAt === null) return 'Not used yet';
  const times = rule.hitCount === 1 ? 'Filed 1 transaction' : `Filed ${rule.hitCount} transactions`;
  return `${times}, last on ${formatShortDate(rule.lastHitAt.slice(0, 10), today)}`;
}

export function ruleOrigin(rule: Pick<RuleView, 'createdVia' | 'createdAt'>, today: string): string {
  return `${VIA[rule.createdVia]}, ${formatShortDate(rule.createdAt.slice(0, 10), today)}`;
}

/** 'Undone 30 Oct', for the muted Undone section (the iPhone app's words). */
export function ruleUndone(rule: Pick<RuleView, 'undoneAt'>, today: string): string {
  return rule.undoneAt === null ? 'Undone' : `Undone ${formatShortDate(rule.undoneAt.slice(0, 10), today)}`;
}
