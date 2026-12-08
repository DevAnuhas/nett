/**
 * The rule a refile saves (packages/app-api/src/refile.ts): derived exactly as `ruleFromAnswer`
 * derives it, and when an existing rule may be reused instead of saving a new one.
 */
import { actionFits, actionKey, compareRules, deriveRule, ruleMatches } from '@nett/core/rules/index.ts';
import type { ClassifySubject, RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule } from '@nett/core/types.ts';
import type { Ctx } from '@nett/server';
import { loadActiveRules } from '@nett/server/engine/context.ts';
import { placeCurrencies } from '@nett/server/engine/places.ts';
import type { Places } from '@nett/server/engine/places.ts';
import type { TxnSnapshot } from '@nett/server/engine/reclassify.ts';
import { ruleSubjects } from '@nett/server/engine/rule-subjects.ts';

/** What a rule for this payment matches on (its subject) and the rule `ruleFromAnswer` would derive. */
export interface RuleBasis {
  subject: ClassifySubject;
  draft: RuleDraft;
}

/** The subject and draft `ruleFromAnswer` would use for this payment and category; null: nothing safe to match. */
export async function ruleBasis(ctx: Ctx, txn: TxnSnapshot, categoryId: string): Promise<RuleBasis | null> {
  const subjects = await ruleSubjects(ctx, [txn]);
  const subject = subjects.get(txn.id) ?? null;
  if (subject === null) return null;
  const draft = deriveRule(subject, { type: 'categorize', categoryId });
  return draft === null ? null : { subject, draft };
}

/** Same match, no amount bounds, same action (split shares in any order): the rule a refile would save. */
function sameAsDraft(rule: Rule, draft: RuleDraft): boolean {
  return (
    rule.accountId === draft.accountId &&
    rule.matchField === draft.matchField &&
    rule.matchOp === draft.matchOp &&
    rule.pattern === draft.pattern &&
    rule.direction === draft.direction &&
    rule.amountMinMinor === null &&
    rule.amountMaxMinor === null &&
    actionKey(rule.action) === actionKey(draft.action)
  );
}

/**
 * The rule to reuse instead of saving a twin: the active rule that files this payment's subject
 * (the core's `classify` order: the most specific, then the newest, classifying rule), when it is
 * exactly the rule this refile would save. An identical rule that a newer, different rule outranks
 * is not reused (review-20): a new one is saved, so the owner's latest choice wins, and Undo then
 * removes only that new rule and puts the order back as it was.
 */
export async function reusableRule(ctx: Ctx, places: Places, basis: RuleBasis): Promise<Rule | null> {
  const currencies = placeCurrencies(places);
  const active = await loadActiveRules(ctx);
  const [filing] = active
    .filter((r) => r.action.type !== 'tag')
    .filter((r) => ruleMatches(r, basis.subject) && actionFits(r.action, basis.subject, currencies))
    .toSorted(compareRules);
  return filing !== undefined && sameAsDraft(filing, basis.draft) ? filing : null;
}

/**
 * Serialises refiles that would save the same rule for the same owner, until the transaction ends:
 * two at once would otherwise both see no rule and save twins (review-20).
 */
export async function lockRuleKey(ctx: Ctx, draft: RuleDraft): Promise<void> {
  const key = [
    'app.refile',
    ctx.actor.userId,
    draft.accountId ?? '-',
    draft.matchField,
    draft.matchOp,
    draft.pattern,
    draft.direction,
    actionKey(draft.action),
  ].join('|');
  await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}
