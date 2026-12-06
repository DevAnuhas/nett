/**
 * Question groups (contracts-5 §A): a question's group key is exactly the subject a rule derived
 * from its answer would match, so one answer can file the whole group with one rule.
 */
import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, record } from 'fast-check';
import type { Rule, RuleAction } from '../../src/types.ts';
import { deriveRule, questionGroupKey, ruleMatches } from '../../src/rules/index.ts';
import type { ClassifySubject, RuleDraft } from '../../src/rules/index.ts';

const cafe: ClassifySubject = {
  accountId: 'combank',
  direction: 'debit',
  amountMinor: 85_000,
  merchant: 'SAMPLE CAFE',
  description: 'PURCHASE SAMPLE CAFE COLOMBO 03 1234',
};

function asRule(draft: RuleDraft): Rule {
  return {
    ...draft,
    id: 'derived',
    amountMinMinor: null,
    amountMaxMinor: null,
    active: true,
    createdAt: '2026-12-03T00:00:00Z',
  };
}

/** The rule an answer would save, as stored (throws when none can be derived). */
function derivedRule(from: ClassifySubject, action: RuleAction): Rule {
  const draft = deriveRule(from, action);
  if (draft === null) throw new Error('no rule can be derived');
  return asRule(draft);
}

describe('questionGroupKey', () => {
  it('keys a merchant by direction and normalised name, whatever the place', () => {
    expect([
      questionGroupKey({ ...cafe, merchant: 'Sample  cafe ' }),
      questionGroupKey({ ...cafe, accountId: 'sampath' }),
    ]).toStrictEqual(['m:debit:SAMPLE CAFE', 'm:debit:SAMPLE CAFE']);
  });

  it('keys a bare description by direction, place and its non-volatile words', () => {
    expect(questionGroupKey({ ...cafe, merchant: null, description: 'K PERERA 0001234567 03/11/26' })).toBe(
      'd:debit:combank:K PERERA',
    );
  });

  it('falls back to the description when the merchant has under three letters', () => {
    expect(questionGroupKey({ ...cafe, merchant: 'AB 12', description: 'SAMPLE TRADERS 7781' })).toBe(
      'd:debit:combank:SAMPLE TRADERS',
    );
  });

  it('never puts money in and money out in one group', () => {
    expect(questionGroupKey({ ...cafe, direction: 'credit' })).toBe('m:credit:SAMPLE CAFE');
  });

  it('is null (the question stays single) when no safe pattern remains', () => {
    expect([
      questionGroupKey({ ...cafe, merchant: null, description: '12345678 TO 31-10-2026' }),
      questionGroupKey({ ...cafe, merchant: null, description: `${'SAMPLE '.repeat(20)}SHOP` }),
    ]).toStrictEqual([null, null]);
  });
});

describe('merchant rules and transfers', () => {
  it('no longer scopes a merchant rule to one place, even for a transfer', () => {
    expect(deriveRule(cafe, { type: 'transfer', toAccountId: 'wallet' })).toMatchObject({
      accountId: null,
      matchField: 'merchant',
      pattern: 'SAMPLE CAFE',
    });
  });

  it('never applies a transfer rule to the place it transfers to', () => {
    const rule = derivedRule(cafe, { type: 'transfer', toAccountId: 'wallet' });
    expect([ruleMatches(rule, cafe), ruleMatches(rule, { ...cafe, accountId: 'wallet' })]).toStrictEqual([
      true,
      false,
    ]);
  });
});

/** Few names, places and directions, so random subjects collide into real groups. */
const subject = record({
  accountId: constantFrom<string | null>('combank', 'sampath', null),
  direction: constantFrom<'debit' | 'credit'>('debit', 'credit'),
  amountMinor: integer({ min: 1, max: 10_000_000 }),
  merchant: constantFrom<string | null>(null, 'SAMPLE CAFE', 'Sample  Cafe', 'AB', 'SAMPLE MART 22'),
  description: constantFrom(
    'K PERERA 0001234567 03/11/26',
    'K PERERA 99/12',
    'PURCHASE SAMPLE CAFE 1234',
    'SAMPLE MART',
    '12345678 TO 31-10-2026',
  ),
});

/** Every non-tag action; transfers go to a place no subject is on (a transfer to itself is refused). */
const actions: RuleAction[] = [
  { type: 'categorize', categoryId: 'eating-out' },
  { type: 'person', personId: 'ama' },
  { type: 'split', categoryId: 'groceries', myWeight: 1, shares: [{ personId: 'ama', weight: 1 }] },
  { type: 'transfer', toAccountId: 'wallet' },
  { type: 'income', incomeAccountId: 'salary' },
];

function groups(subjects: readonly ClassifySubject[]): ClassifySubject[][] {
  const byKey = new Map<string, ClassifySubject[]>();
  for (const s of subjects) {
    const key = questionGroupKey(s);
    if (key !== null) byKey.set(key, [...(byKey.get(key) ?? []), s]);
  }
  return [...byKey.values()];
}

/** Whether a rule derived from each member of each group matches every member of that group. */
function everyRuleMatchesItsGroup(subjects: readonly ClassifySubject[], action: RuleAction): boolean {
  return groups(subjects).every((members) =>
    members.every((from) => {
      const draft = deriveRule(from, action);
      return draft !== null && members.every((m) => ruleMatches(asRule(draft), m));
    }),
  );
}

describe('a rule from any member of a group matches every member (property)', () => {
  it('holds for every non-tag action, transfers included', () => {
    assert(
      property(
        array(subject, { minLength: 1, maxLength: 30 }),
        constantFrom(...actions),
        (subjects, action) => everyRuleMatchesItsGroup(subjects, action),
      ),
      { numRuns: 400 },
    );
  });

  it('has a key exactly when a rule can be derived', () => {
    assert(
      property(
        subject,
        constantFrom(...actions),
        (s, action) => (questionGroupKey(s) === null) === (deriveRule(s, action) === null),
      ),
      { numRuns: 400 },
    );
  });
});
