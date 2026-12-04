/**
 * The rule a refile files by (src/refile-rule.ts, review-21): the rule `ruleFromAnswer` would
 * derive, unless the rule that files this payment today is more specific (core compareRules), then
 * that rule's match with the new category. The identical rule that files it is reused. Every case
 * also checks the point of it all: with the chosen rule in place, the core's classify files the
 * next payment like this one under the new category. Synthetic ids, places and merchants only.
 */
import { describe, expect, it } from 'vitest';
import { classify, deriveRule } from '@nett/core/rules/index.ts';
import type { ClassifySubject, RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule, RuleAction } from '@nett/core/types.ts';
import { chooseRefileRule, filingRule, refileRuleKey } from '../../src/refile-rule.ts';
import type { RefileRuleChoice, RefileRuleShape } from '../../src/refile-rule.ts';

const CASH = '00000000-0000-4000-8000-00000000ca5e';
const COMBANK = '00000000-0000-4000-8000-0000000c0b4c';
const WALLET_USD = '00000000-0000-4000-8000-0000000005d0';
const GROCERIES = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const SNACKS = '00000000-0000-4000-8000-000000000003';
const PROJECT = '00000000-0000-4000-8000-000000000004';
const USER = '00000000-0000-4000-8000-0000000000aa';

/** When the rules in these cases were saved, oldest first; a rule saved now is newer than all. */
const SEPTEMBER = '2026-09-01T09:00:00.000Z';
const OCTOBER = '2026-10-01T09:00:00.000Z';
const NOVEMBER = '2026-11-01T09:00:00.000Z';
const SAVED_NOW = '2026-12-04T09:00:00.000Z';

function categorize(categoryId: string): RuleAction {
  return { type: 'categorize', categoryId };
}

/** A Rs 900.00 Cash spend without a merchant (the review-21 repros' payment). */
function cashSpend(description: string): ClassifySubject {
  return { accountId: CASH, direction: 'debit', amountMinor: 90_000, merchant: null, description };
}

/** An owner's active rule: a description rule on Cash, money out, filing under Household in October, unless told otherwise. */
function rule(id: string, overrides: Partial<Rule>): Rule {
  return {
    id,
    accountId: CASH,
    matchField: 'description',
    matchOp: 'contains',
    pattern: 'SAMPLE BAKERY',
    direction: 'debit',
    amountMinMinor: null,
    amountMaxMinor: null,
    action: categorize(HOUSEHOLD),
    active: true,
    createdAt: OCTOBER,
    ...overrides,
  };
}

/** What ruleFromAnswer would save for this payment filed under Groceries. */
function draftFor(subject: ClassifySubject): RuleDraft {
  const draft = deriveRule(subject, categorize(GROCERIES));
  if (draft === null) throw new Error('setup: nothing safe to match');
  return draft;
}

function choose(subject: ClassifySubject, rules: readonly Rule[]): RefileRuleChoice {
  return chooseRefileRule(draftFor(subject), subject, rules, new Map([[CASH, 'LKR']]));
}

/** The category the core files the next payment like `subject` under, once the choice stands. */
function nextFiledUnder(subject: ClassifySubject, rules: readonly Rule[], choice: RefileRuleChoice): string {
  const standing =
    choice.kind === 'reuse'
      ? rules
      : [...rules, { ...choice.rule, id: 'saved-by-refile', active: true, createdAt: SAVED_NOW }];
  const result = classify(subject, {
    rules: standing,
    templates: [],
    history: new Map(),
    placeCurrencies: new Map([[CASH, 'LKR']]),
  });
  if (result.source !== 'rule' || result.action.type !== 'categorize') return 'not filed by a rule';
  return result.action.categoryId;
}

/** The choice, and where the next payment like this one goes with it. */
function outcome(
  subject: ClassifySubject,
  rules: readonly Rule[],
): { choice: RefileRuleChoice; next: string } {
  const choice = choose(subject, rules);
  return { choice, next: nextFiledUnder(subject, rules, choice) };
}

/** The rule `ruleFromAnswer` derives for a Sample bakery Cash spend filed under Groceries. */
function bakeryDraft(): RefileRuleShape {
  return {
    accountId: CASH,
    matchField: 'description',
    matchOp: 'contains',
    pattern: 'SAMPLE BAKERY',
    direction: 'debit',
    amountMinMinor: null,
    amountMaxMinor: null,
    action: categorize(GROCERIES),
  };
}

/** The rule a choice saves; a reuse fails the test. */
function savedShape(choice: RefileRuleChoice): RefileRuleShape {
  if (choice.kind !== 'save') throw new Error(`expected a rule to save, got a reused ${choice.rule.id}`);
  return choice.rule;
}

/** The lock key of the bakery draft with `overrides`, for `userId`. */
function key(overrides: Partial<RefileRuleShape> = {}, userId = USER): string {
  return refileRuleKey(userId, { ...bakeryDraft(), ...overrides });
}

describe('filingRule: the rule that files the payment today, in the order classify uses', () => {
  it('is null when no active rule matches', () => {
    expect(filingRule(cashSpend('Sample bakery'), [], new Map())).toBeNull();
  });

  it('is the most specific classifying rule, newest among equals', () => {
    const rules = [
      rule('global', { accountId: null, createdAt: NOVEMBER }),
      rule('older', { createdAt: SEPTEMBER }),
      rule('newer', { createdAt: OCTOBER }),
    ];
    expect(filingRule(cashSpend('Sample bakery'), rules, new Map())?.id).toBe('newer');
  });

  it('skips rules that would not file it: inactive, tag, another place, money in, out of range, a transfer abroad', () => {
    const rules = [
      rule('inactive', { matchOp: 'equals', active: false }),
      rule('tag', { matchOp: 'equals', action: { type: 'tag', projectId: PROJECT } }),
      rule('combank', { accountId: COMBANK }),
      rule('money-in', { direction: 'credit' }),
      rule('above-range', { amountMinMinor: 100_000 }),
      rule('below-range', { amountMaxMinor: 50_000 }),
      rule('to-usd-wallet', { matchOp: 'equals', action: { type: 'transfer', toAccountId: WALLET_USD } }),
      rule('files-it', { accountId: null, createdAt: SEPTEMBER }),
    ];
    const currencies = new Map([
      [CASH, 'LKR'],
      [WALLET_USD, 'USD'],
    ]);
    expect(filingRule(cashSpend('Sample bakery'), rules, currencies)?.id).toBe('files-it');
  });
});

describe('chooseRefileRule: the draft unless a more specific rule would still beat it', () => {
  it('saves the draft when no rule files the payment', () => {
    expect(outcome(cashSpend('Sample bakery'), [])).toStrictEqual({
      choice: { kind: 'save', rule: bakeryDraft() },
      next: GROCERIES,
    });
  });

  it('reuses the identical rule when it is the one that files the payment', () => {
    const identical = rule('identical', { action: categorize(GROCERIES), createdAt: SEPTEMBER });
    const rules = [identical, rule('global-newer', { accountId: null, createdAt: NOVEMBER })];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'reuse', rule: identical },
      next: GROCERIES,
    });
  });

  it('saves the draft over a newer, equally specific rule: it wins on recency (review-20)', () => {
    const rules = [
      rule('identical', { action: categorize(GROCERIES), createdAt: SEPTEMBER }),
      rule('newer', { createdAt: NOVEMBER }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: bakeryDraft() },
      next: GROCERIES,
    });
  });

  it('saves the draft, without amount bounds, over a newer amount-bounded rule of the same match', () => {
    const rules = [
      rule('identical', { action: categorize(GROCERIES), createdAt: SEPTEMBER }),
      rule('bounded-newer', { amountMaxMinor: 100_000, createdAt: NOVEMBER }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: bakeryDraft() },
      next: GROCERIES,
    });
  });

  it('saves the draft over a less specific rule: one on any place, a looser op, a shorter pattern', () => {
    const rules = [
      rule('any-place', { accountId: null, matchOp: 'equals', createdAt: NOVEMBER }),
      rule('shorter', { pattern: 'BAKERY', createdAt: NOVEMBER }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: bakeryDraft() },
      next: GROCERIES,
    });
  });

  it('takes the match of a more specific rule (starts_with over contains): review-21 repro 1', () => {
    const rules = [rule('starts-with', { matchOp: 'starts_with', createdAt: OCTOBER })];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: { ...bakeryDraft(), matchOp: 'starts_with' } },
      next: GROCERIES,
    });
  });

  it('takes the match of a more specific rule above an identical one, never reusing the identical one: repro 2', () => {
    const rules = [
      rule('identical', { action: categorize(GROCERIES), createdAt: SEPTEMBER }),
      rule('equals', { matchOp: 'equals', createdAt: OCTOBER }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: { ...bakeryDraft(), matchOp: 'equals' } },
      next: GROCERIES,
    });
  });

  it('takes the match of a rule with a longer pattern', () => {
    // The draft drops the street number: 'SAMPLE BAKERY MAIN'. The owner's rule keeps it.
    const subject = cashSpend('Sample bakery 42 Main');
    const rules = [rule('longer', { pattern: 'SAMPLE BAKERY 42 MAIN' })];
    expect(draftFor(subject).pattern).toBe('SAMPLE BAKERY MAIN');
    expect(outcome(subject, rules)).toStrictEqual({
      choice: { kind: 'save', rule: { ...bakeryDraft(), pattern: 'SAMPLE BAKERY 42 MAIN' } },
      next: GROCERIES,
    });
  });

  it("takes a place-scoped rule's match over a merchant draft on any place", () => {
    const subject: ClassifySubject = { ...cashSpend('POS 1234 SAMPLE CAFE'), merchant: 'SAMPLE CAFE' };
    const rules = [rule('on-cash', { matchField: 'merchant', matchOp: 'contains', pattern: 'SAMPLE' })];
    expect(draftFor(subject)).toMatchObject({ accountId: null, matchField: 'merchant', matchOp: 'equals' });
    expect(outcome(subject, rules)).toStrictEqual({
      choice: {
        kind: 'save',
        rule: { ...bakeryDraft(), matchField: 'merchant', matchOp: 'contains', pattern: 'SAMPLE' },
      },
      next: GROCERIES,
    });
  });

  it("keeps a more specific rule's amount bounds and direction", () => {
    const rules = [
      rule('bounded', {
        matchOp: 'starts_with',
        direction: 'any',
        amountMinMinor: 10_000,
        amountMaxMinor: 100_000,
      }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: {
        kind: 'save',
        rule: {
          ...bakeryDraft(),
          matchOp: 'starts_with',
          direction: 'any',
          amountMinMinor: 10_000,
          amountMaxMinor: 100_000,
        },
      },
      next: GROCERIES,
    });
  });

  it('reuses a more specific rule that already files under the category: nothing to save', () => {
    const specific = rule('specific', { matchOp: 'starts_with', action: categorize(GROCERIES) });
    expect(outcome(cashSpend('Sample bakery'), [specific])).toStrictEqual({
      choice: { kind: 'reuse', rule: specific },
      next: GROCERIES,
    });
  });

  it("saves a twin of the target's rule when a newer one with its match outranks it", () => {
    // Both starts_with; Household is newer, so Groceries' rule no longer files the payment.
    const rules = [
      rule('groceries', { matchOp: 'starts_with', action: categorize(GROCERIES), createdAt: SEPTEMBER }),
      rule('household', { matchOp: 'starts_with', createdAt: OCTOBER }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: { ...bakeryDraft(), matchOp: 'starts_with' } },
      next: GROCERIES,
    });
  });

  it('copies only the match: the rule saved carries no id, date or state of the rule it copies', () => {
    const { choice } = outcome(cashSpend('Sample bakery'), [rule('equals', { matchOp: 'equals' })]);
    expect(Object.keys(savedShape(choice)).toSorted()).toStrictEqual(Object.keys(bakeryDraft()).toSorted());
  });

  it('ignores a more specific rule that would not file the payment (a tag rule, a rule on another place)', () => {
    const rules = [
      rule('tag', { matchOp: 'equals', action: { type: 'tag', projectId: PROJECT } }),
      rule('snacks-elsewhere', { accountId: COMBANK, matchOp: 'equals', action: categorize(SNACKS) }),
    ];
    expect(outcome(cashSpend('Sample bakery'), rules)).toStrictEqual({
      choice: { kind: 'save', rule: bakeryDraft() },
      next: GROCERIES,
    });
  });
});

describe('refileRuleKey: the advisory lock follows the rule actually saved', () => {
  it('is the same for the same owner, match and action, whatever else the rule carries', () => {
    const saved = rule('saved', { action: categorize(GROCERIES), createdAt: NOVEMBER });
    expect(refileRuleKey(USER, saved)).toBe(key());
  });

  it('is the same for a split whose shares come in another order', () => {
    const shares = [
      { personId: 'a', weight: 1 },
      { personId: 'b', weight: 2 },
    ];
    const split = (s: typeof shares): RuleAction => ({
      type: 'split',
      categoryId: GROCERIES,
      myWeight: 1,
      shares: s,
    });
    expect(key({ action: split(shares) })).toBe(key({ action: split(shares.toReversed()) }));
  });

  it('differs by owner and by every part of the match and the action', () => {
    const variants = [
      key({}, '00000000-0000-4000-8000-0000000000bb'),
      key({ accountId: null }),
      key({ matchField: 'merchant' }),
      key({ matchOp: 'starts_with' }),
      key({ pattern: 'SAMPLE BAKERS' }),
      key({ direction: 'any' }),
      key({ amountMinMinor: 1 }),
      key({ amountMaxMinor: 1 }),
      key({ action: categorize(HOUSEHOLD) }),
    ];
    expect(new Set([key(), ...variants]).size).toBe(variants.length + 1);
  });
});
