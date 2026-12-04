/**
 * The rule a refile files by (packages/app-api/src/refile.ts): which rule it saves, or which
 * active rule it reuses instead, and the advisory lock around that choice.
 *
 * The rule must file the next payment like this one under the new category, in the core's order
 * (compareRules: place-scoped before any place, equals before starts_with before contains, the
 * longer pattern, then the newest). The rule `ruleFromAnswer` would derive (the draft) does that
 * unless the rule that files the payment today is more specific: saved anyway, it would lose to
 * that rule (review-21). So (`chooseRefileRule`):
 *
 * 1. The rule that files the payment today (`filingRule`): the first classifying rule `classify`
 *    picks for its subject.
 * 2. The match to save: the draft's (no amount bounds), unless the filing rule outranks a draft
 *    saved now; then the filing rule's whole match (place, field, op, pattern, direction, amount
 *    bounds), which ties with it on specificity and wins on recency.
 * 3. That match with the new category is the rule. When the filing rule is exactly it, the filing
 *    rule is reused (`created: false`); otherwise it is saved (`created: true`), even when an
 *    identical rule further down exists: that one files nothing now, and Undo removes only the
 *    new rule, which puts the order back as it was.
 */
import { actionFits, actionKey, compareRules, deriveRule, ruleMatches } from '@nett/core/rules/index.ts';
import type { ClassifySubject, PlaceCurrencies, RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule, RuleAction } from '@nett/core/types.ts';
import { NettError } from '@nett/server';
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

/** A rule as a refile saves it: everything a rule matches and ranks by, and its action. */
export type RefileRuleShape = Pick<
  Rule,
  'accountId' | 'matchField' | 'matchOp' | 'pattern' | 'direction' | 'amountMinMinor' | 'amountMaxMinor'
> & { action: RuleAction };

/** The rule a refile files by: an active rule it reuses, or a new one it saves. */
export type RefileRuleChoice = { kind: 'reuse'; rule: Rule } | { kind: 'save'; rule: RefileRuleShape };

/**
 * A created_at no rule has yet: a rule saved now ranks as the newest, since rules are only ever
 * inserted with created_at = now() (insertRule). Used only to rank a draft, never stored.
 */
const SAVED_NOW = '9999-12-31T23:59:59.999Z';

/** The most rule keys a refile locks before it gives up: the choice moved under it each time. */
const MAX_LOCKED_KEYS = 3;

/** The subject and draft `ruleFromAnswer` would use for this payment and category; null: nothing safe to match. */
export async function ruleBasis(ctx: Ctx, txn: TxnSnapshot, categoryId: string): Promise<RuleBasis | null> {
  const subjects = await ruleSubjects(ctx, [txn]);
  const subject = subjects.get(txn.id) ?? null;
  if (subject === null) return null;
  const draft = deriveRule(subject, { type: 'categorize', categoryId });
  return draft === null ? null : { subject, draft };
}

/** The rule that files this subject today: the most specific (then newest) classifying rule, as `classify` picks it. */
export function filingRule(
  subject: ClassifySubject,
  rules: readonly Rule[],
  currencies: PlaceCurrencies,
): Rule | null {
  const [first] = rules
    .filter((r) => r.action.type !== 'tag')
    .filter((r) => ruleMatches(r, subject) && actionFits(r.action, subject, currencies))
    .toSorted(compareRules);
  return first ?? null;
}

/** Only what a refile saves of a rule: its match and an action (no id, date or state). */
function shapeOf(match: RefileRuleShape, action: RuleAction): RefileRuleShape {
  return {
    accountId: match.accountId,
    matchField: match.matchField,
    matchOp: match.matchOp,
    pattern: match.pattern,
    direction: match.direction,
    amountMinMinor: match.amountMinMinor,
    amountMaxMinor: match.amountMaxMinor,
    action,
  };
}

function sameRule(rule: Rule, shape: RefileRuleShape): boolean {
  return (
    rule.accountId === shape.accountId &&
    rule.matchField === shape.matchField &&
    rule.matchOp === shape.matchOp &&
    rule.pattern === shape.pattern &&
    rule.direction === shape.direction &&
    rule.amountMinMinor === shape.amountMinMinor &&
    rule.amountMaxMinor === shape.amountMaxMinor &&
    actionKey(rule.action) === actionKey(shape.action)
  );
}

/** The rule a refile files by, given the owner's active rules (see the module comment). Pure. */
export function chooseRefileRule(
  draft: RuleDraft,
  subject: ClassifySubject,
  rules: readonly Rule[],
  currencies: PlaceCurrencies,
): RefileRuleChoice {
  const fresh = shapeOf({ ...draft, amountMinMinor: null, amountMaxMinor: null }, draft.action);
  const filing = filingRule(subject, rules, currencies);
  if (filing === null) return { kind: 'save', rule: fresh };
  const draftSavedNow: Rule = { ...fresh, id: '', active: true, createdAt: SAVED_NOW };
  const wanted = compareRules(filing, draftSavedNow) < 0 ? shapeOf(filing, draft.action) : fresh;
  return sameRule(filing, wanted) ? { kind: 'reuse', rule: filing } : { kind: 'save', rule: wanted };
}

/** The choice over the owner's active rules as they are now (the preview reads it unlocked). */
export async function refileRuleChoice(
  ctx: Ctx,
  places: Places,
  basis: RuleBasis,
): Promise<RefileRuleChoice> {
  const rules = await loadActiveRules(ctx);
  return chooseRefileRule(basis.draft, basis.subject, rules, placeCurrencies(places));
}

/** The advisory-lock key of a rule a refile files by: the owner, the whole match and the action. */
export function refileRuleKey(userId: string, rule: RefileRuleShape): string {
  return JSON.stringify([
    'app.refile',
    userId,
    rule.accountId,
    rule.matchField,
    rule.matchOp,
    rule.pattern,
    rule.direction,
    rule.amountMinMinor,
    rule.amountMaxMinor,
    actionKey(rule.action),
  ]);
}

/**
 * The choice, made while holding the transaction-scoped advisory lock on the rule it files by, so
 * refiles that would save the same rule wait for each other: two at once would otherwise both see
 * no such rule and save twins (review-20). The key follows the rule actually chosen, so the rules
 * are read again once it is held; when another refile changed them in between and the choice
 * moved, its new key is locked too. A choice that keeps moving is refused, to be tried again.
 */
export async function lockRefileRule(ctx: Ctx, places: Places, basis: RuleBasis): Promise<RefileRuleChoice> {
  const held = new Set<string>();
  let choice = await refileRuleChoice(ctx, places, basis);
  let key = refileRuleKey(ctx.actor.userId, choice.rule);
  while (!held.has(key)) {
    if (held.size === MAX_LOCKED_KEYS) {
      throw new NettError('conflict', 'Your rules changed while this one was saved. Try again.');
    }
    // oxlint-disable-next-line no-await-in-loop -- each lock is taken before the rules are read again
    await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    held.add(key);
    // oxlint-disable-next-line no-await-in-loop -- the read must follow the lock it depends on
    choice = await refileRuleChoice(ctx, places, basis);
    key = refileRuleKey(ctx.actor.userId, choice.rule);
  }
  return choice;
}
