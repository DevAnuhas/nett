/**
 * Review-25 of the refile ranking fix (src/refile-rule.ts): `chooseRefileRule` held against the
 * core's `classify` over generated rule sets, plus the cases where copying the filing rule's whole
 * match reaches further than "payments like this one".
 *
 * What should hold (and does):
 *   T1  the payment refiled: with the chosen rule standing, classify files the same subject under
 *       the new category, whatever the owner's rules (scope, op, pattern, direction, bounds, tag,
 *       inactive, ties on recency, transfers that do not fit);
 *   T2  a retried refile reuses the rule the first one saved (created: false, no twin).
 * What the copy breaks (these fail on 99f590c):
 *   T3  a refile changes the filing only of payments like this one: those the rule an answer
 *       would save (the draft) matches. Copying a broad rule re-files every payment it matches;
 *   T4  the same, by hand: an owner's "Description contains POS on ComBank" rule;
 *   T5  the rule saved files the next payment like this one at any amount, as its summary
 *       ("... -> Groceries", no bounds) says. A copied bounded rule files only inside the bounds,
 *       and bounds never decide rank, so copying them buys nothing.
 *
 * Synthetic ids, places, merchants and descriptions only.
 */
import { describe, expect, it } from 'vitest';
import {
  array,
  assert,
  boolean,
  constant,
  constantFrom,
  integer,
  oneof,
  option,
  pre,
  property,
  record,
} from 'fast-check';
import type { Arbitrary } from 'fast-check';
import { classify, deriveRule, ruleMatches, ruleSummary } from '@nett/core/rules/index.ts';
import type { ClassifySubject, RuleDraft } from '@nett/core/rules/index.ts';
import type { Rule, RuleAction } from '@nett/core/types.ts';
import { chooseRefileRule } from '../../src/refile-rule.ts';
import type { RefileRuleChoice } from '../../src/refile-rule.ts';

const CASH = '00000000-0000-4000-8000-00000000ca5e';
const COMBANK = '00000000-0000-4000-8000-0000000c0b4c';
const WALLET_USD = '00000000-0000-4000-8000-0000000005d0';
const GROCERIES = '00000000-0000-4000-8000-000000000001';
const HOUSEHOLD = '00000000-0000-4000-8000-000000000002';
const SNACKS = '00000000-0000-4000-8000-000000000003';
const PROJECT = '00000000-0000-4000-8000-000000000004';
const PERSON = '00000000-0000-4000-8000-000000000005';

const CURRENCIES: ReadonlyMap<string, string> = new Map([
  [CASH, 'LKR'],
  [COMBANK, 'LKR'],
  [WALLET_USD, 'USD'],
]);

const NAMES: ReadonlyMap<string, string> = new Map([
  [CASH, 'Cash'],
  [COMBANK, 'ComBank'],
  [GROCERIES, 'Groceries'],
  [HOUSEHOLD, 'Household'],
]);

/** Owner rules are saved on one of these days (equal days make recency ties); a refile saves later. */
const SAVED_BEFORE = ['2026-09-01T09:00:00.000Z', '2026-10-01T09:00:00.000Z', '2026-11-01T09:00:00.000Z'];
const SAVED_BY_REFILE = '2026-12-04T09:00:00.000Z';
const SAVED_ID = 'zz-saved-by-refile';

/** Fixed seeds: the properties replay the same cases under every vitest seed. */
const RUNS = { seed: 25, numRuns: 4000 } as const;

function categorize(categoryId: string): RuleAction {
  return { type: 'categorize', categoryId };
}

const subjectArb: Arbitrary<ClassifySubject> = record({
  accountId: constantFrom(CASH, COMBANK),
  direction: constantFrom<'debit' | 'credit'>('debit', 'credit'),
  amountMinor: integer({ min: 1, max: 300_000 }),
  merchant: constantFrom<string | null>(
    null,
    'SAMPLE CAFE',
    'SAMPLE CAFE ANNEX',
    'OTHER SHOP',
    'Sample-Cafe',
  ),
  description: constantFrom(
    'POS 1234 SAMPLE CAFE',
    'SAMPLE CAFE',
    'Sample cafe annex 42',
    'POS 99 OTHER SHOP',
    'SAMPLE BAKERY 42 MAIN',
    'IB CEFT SAMPLE PERSON 03/11/26',
  ),
});

const actionArb: Arbitrary<RuleAction> = oneof(
  constantFrom(categorize(HOUSEHOLD), categorize(SNACKS), categorize(GROCERIES)),
  constantFrom<RuleAction>(
    { type: 'transfer', toAccountId: COMBANK },
    { type: 'transfer', toAccountId: CASH },
    { type: 'transfer', toAccountId: WALLET_USD },
    { type: 'person', personId: PERSON },
    { type: 'tag', projectId: PROJECT },
    { type: 'split', categoryId: HOUSEHOLD, myWeight: 1, shares: [{ personId: PERSON, weight: 1 }] },
  ),
);

const ruleBodyArb = record({
  accountId: constantFrom<string | null>(null, CASH, COMBANK),
  matchField: constantFrom<Rule['matchField']>('merchant', 'description'),
  matchOp: constantFrom<Rule['matchOp']>('equals', 'starts_with', 'contains'),
  pattern: constantFrom(
    'SAMPLE',
    'SAMPLE CAFE',
    'Sample cafe',
    'SAMPLE CAFE ANNEX',
    'POS',
    'POS SAMPLE CAFE',
    'CAFE',
    'OTHER SHOP',
    'SAMPLE BAKERY',
    'SAMPLE BAKERY 42 MAIN',
  ),
  direction: constantFrom<Rule['direction']>('any', 'debit', 'credit'),
  amountMinMinor: option(integer({ min: 0, max: 200_000 }), { nil: null }),
  amountMaxMinor: option(integer({ min: 0, max: 300_000 }), { nil: null }),
  action: actionArb,
  active: oneof(constant(true), constant(true), boolean()),
  createdAt: constantFrom(...SAVED_BEFORE),
});

/** The owner's rules: ids in order, so equal dates fall back to the id as compareRules does. */
const rulesArb: Arbitrary<Rule[]> = array(ruleBodyArb, { maxLength: 8 }).map((bodies) =>
  bodies.map((b, i) => ({ ...b, id: `r${String(i)}` })),
);

/** The rule an answer would save for this payment filed under Groceries; null: nothing safe. */
function draftFor(subject: ClassifySubject): RuleDraft | null {
  return deriveRule(subject, categorize(GROCERIES));
}

/** The draft as a rule, to ask which payments it matches. */
function draftRule(draft: RuleDraft): Rule {
  return {
    ...draft,
    amountMinMinor: null,
    amountMaxMinor: null,
    id: 'draft',
    active: true,
    createdAt: SAVED_BY_REFILE,
  };
}

/** The owner's rules once the choice stands: unchanged on a reuse, plus the saved rule otherwise. */
function standing(rules: readonly Rule[], choice: RefileRuleChoice): Rule[] {
  if (choice.kind === 'reuse') return [...rules];
  return [...rules, { ...choice.rule, id: SAVED_ID, active: true, createdAt: SAVED_BY_REFILE }];
}

/** What a payment is filed under by rules: a category id, another action's key, or 'no rule'. */
function filedBy(subject: ClassifySubject, rules: readonly Rule[]): string {
  const result = classify(subject, { rules, templates: [], history: new Map(), placeCurrencies: CURRENCIES });
  if (result.source !== 'rule') return 'no rule';
  return result.action.type === 'categorize' ? result.action.categoryId : result.action.type;
}

/** A refile of the payment like `subject` to Groceries: the draft, the choice and the rules after it. */
interface Refiled {
  draft: RuleDraft;
  choice: RefileRuleChoice;
  after: Rule[];
}

/** The refile, or null when the payment has nothing safe to match (no rule). */
function refile(subject: ClassifySubject, rules: readonly Rule[]): Refiled | null {
  const draft = draftFor(subject);
  if (draft === null) return null;
  const choice = chooseRefileRule(draft, subject, rules, CURRENCIES);
  return { draft, choice, after: standing(rules, choice) };
}

/** The refile of a hand-written case, which always has something safe to match. */
function refileCase(subject: ClassifySubject, rules: readonly Rule[]): Refiled {
  const done = refile(subject, rules);
  if (done === null) throw new Error('setup: nothing safe to match');
  return done;
}

/** The id of the rule a choice files by once it stands. */
function standingId(choice: RefileRuleChoice): string {
  return choice.kind === 'reuse' ? choice.rule.id : SAVED_ID;
}

/** The id a choice reuses, or null when it saves. */
function reusedId(choice: RefileRuleChoice): string | null {
  return choice.kind === 'reuse' ? choice.rule.id : null;
}

/** The choice's rule as the app reads it. */
function summaryOf(choice: RefileRuleChoice): string {
  return ruleSummary(choice.rule, NAMES);
}

/** An owner's active rule on money out, saved in October, unless told otherwise. */
function ownerRule(id: string, overrides: Partial<Rule>): Rule {
  return {
    id,
    accountId: COMBANK,
    matchField: 'description',
    matchOp: 'contains',
    pattern: 'POS',
    direction: 'debit',
    amountMinMinor: null,
    amountMaxMinor: null,
    action: categorize(HOUSEHOLD),
    active: true,
    createdAt: SAVED_BEFORE[1] ?? '',
    ...overrides,
  };
}

describe('review-25: chooseRefileRule against classify, generated', () => {
  it('files the refiled payment like this one under the new category, for any rule set (T1)', () => {
    assert(
      property(subjectArb, rulesArb, (subject, rules) => {
        const done = refile(subject, rules);
        pre(done !== null);
        expect({ filed: filedBy(subject, done.after), action: done.choice.rule.action }).toStrictEqual({
          filed: GROCERIES,
          action: categorize(GROCERIES),
        });
      }),
      RUNS,
    );
  });

  it('reuses the rule the first refile saved when retried: no twin (T2)', () => {
    assert(
      property(subjectArb, rulesArb, (subject, rules) => {
        const first = refile(subject, rules);
        pre(first !== null);
        const again = chooseRefileRule(first.draft, subject, first.after, CURRENCIES);
        expect(reusedId(again)).toBe(standingId(first.choice));
      }),
      RUNS,
    );
  });

  it('changes the filing only of payments like this one (those the draft matches), money out on the same place (T3)', () => {
    assert(
      property(subjectArb, rulesArb, subjectArb, (subject, rules, elsewhere) => {
        const done = refile(subject, rules);
        pre(done !== null);
        // Same place, same direction: only the merchant, description and amount differ.
        const other = { ...elsewhere, accountId: subject.accountId, direction: subject.direction };
        pre(!ruleMatches(draftRule(done.draft), other));
        expect({ other, filed: filedBy(other, done.after) }).toStrictEqual({
          other,
          filed: filedBy(other, rules),
        });
      }),
      RUNS,
    );
  });
});

describe('review-25: what copying the filing rule reaches', () => {
  it('leaves the owner\'s other "POS" payments on ComBank where they were after one SAMPLE CAFE refile (T4)', () => {
    const subject: ClassifySubject = {
      accountId: COMBANK,
      direction: 'debit',
      amountMinor: 90_000,
      merchant: 'SAMPLE CAFE',
      description: 'POS 1234 SAMPLE CAFE',
    };
    const otherShop: ClassifySubject = {
      ...subject,
      merchant: 'OTHER SHOP',
      description: 'POS 99 OTHER SHOP',
      amountMinor: 450_000,
    };
    const rules = [ownerRule('pos-household', {})];
    const done = refileCase(subject, rules);
    expect({
      // Whatever rule outranks the owner's POS rule for the cafe, it must not take every POS payment.
      savedMatchesEveryPos: summaryOf(done.choice).includes('"POS"'),
      cafe: filedBy(subject, done.after),
      otherShopBefore: filedBy(otherShop, rules),
      otherShopAfter: filedBy(otherShop, done.after),
    }).toStrictEqual({
      savedMatchesEveryPos: false,
      cafe: GROCERIES,
      otherShopBefore: HOUSEHOLD,
      otherShopAfter: HOUSEHOLD,
    });
  });

  it("files the next payment like this one at any amount, as the rule's summary reads (T5)", () => {
    const subject: ClassifySubject = {
      accountId: CASH,
      direction: 'debit',
      amountMinor: 90_000,
      merchant: null,
      description: 'Sample grocer',
    };
    const rules = [
      ownerRule('small-grocer', {
        accountId: CASH,
        matchOp: 'starts_with',
        pattern: 'SAMPLE GROCER',
        amountMaxMinor: 100_000,
      }),
    ];
    const done = refileCase(subject, rules);
    const bigger = { ...subject, amountMinor: 150_000 };
    expect({
      summary: summaryOf(done.choice),
      thisOne: filedBy(subject, done.after),
      biggerOne: filedBy(bigger, done.after),
      // What the plain draft (review-21's rule) filed a bigger one under: no rule outranks it there.
      biggerWithDraftOnly: filedBy(bigger, [...rules, draftRule(done.draft)]),
    }).toStrictEqual({
      summary: 'Description starts with "SAMPLE GROCER" on Cash -> Groceries',
      thisOne: GROCERIES,
      biggerOne: GROCERIES,
      biggerWithDraftOnly: GROCERIES,
    });
  });
});
