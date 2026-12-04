/**
 * Plain words for a rule's track record. Days are the owner's calendar day of each instant (D-075),
 * not the UTC date, so a rule used at 00:30 in Colombo is dated that day. Pure.
 */
import type { RuleView } from '@nett/server/contracts.ts';
import { formatShortDate, todayInZone } from './dates';

const VIA: Record<RuleView['createdVia'], string> = {
  answer: 'From your answer',
  agent: 'Added by your agent',
  manual: 'Written by you',
  seed: 'Part of the demo',
};

/** '30 Nov' for an instant, on the owner's calendar. */
function localDay(instant: string, today: string, timeZone: string): string {
  return formatShortDate(todayInZone(new Date(instant), timeZone), today);
}

export function ruleUsage(
  rule: Pick<RuleView, 'hitCount' | 'lastHitAt'>,
  today: string,
  timeZone: string,
): string {
  if (rule.hitCount === 0 || rule.lastHitAt === null) return 'Not used yet';
  const times = rule.hitCount === 1 ? 'Filed 1 transaction' : `Filed ${rule.hitCount} transactions`;
  return `${times}, last on ${localDay(rule.lastHitAt, today, timeZone)}`;
}

export function ruleOrigin(
  rule: Pick<RuleView, 'createdVia' | 'createdAt'>,
  today: string,
  timeZone: string,
): string {
  return `${VIA[rule.createdVia]}, ${localDay(rule.createdAt, today, timeZone)}`;
}

/** 'Undone 30 Oct', for the muted Undone section (the iPhone app's words). */
export function ruleUndone(rule: Pick<RuleView, 'undoneAt'>, today: string, timeZone: string): string {
  return rule.undoneAt === null ? 'Undone' : `Undone ${localDay(rule.undoneAt, today, timeZone)}`;
}
