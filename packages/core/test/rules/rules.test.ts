import { describe, expect, it } from 'vitest';
import type { Rule, RuleAction } from '../../src/types.ts';
import {
  actionFits,
  actionKey,
  classify,
  compareRules,
  deriveRule,
  historyAgreement,
  merchantSimilarity,
  normalizePattern,
  ruleMatches,
  ruleSummary,
  stripVolatile,
  templateMatches,
  textKey,
} from '../../src/rules/index.ts';
import type { ClassifySubject, SharedBillTemplate } from '../../src/rules/index.ts';

function rule(over: Partial<Rule> & Pick<Rule, 'id'>): Rule {
  return {
    accountId: null,
    matchField: 'description',
    matchOp: 'contains',
    pattern: 'K PERERA',
    direction: 'any',
    amountMinMinor: null,
    amountMaxMinor: null,
    action: { type: 'categorize', categoryId: 'rent' },
    active: true,
    createdAt: '2026-11-01T00:00:00Z',
    ...over,
  };
}

const kPerera: ClassifySubject = {
  accountId: 'combank',
  direction: 'debit',
  amountMinor: 1_500_000,
  merchant: null,
  description: 'K PERERA',
};

const cafe: ClassifySubject = {
  accountId: 'combank',
  direction: 'debit',
  amountMinor: 85_000,
  merchant: 'SAMPLE CAFE',
  description: 'PURCHASE   SAMPLE CAFE COLOMBO 05',
};

describe('text helpers', () => {
  it('normalises patterns to upper case with single spaces', () => {
    expect(normalizePattern('  k   perera ')).toBe('K PERERA');
  });

  it('builds comparison keys without punctuation', () => {
    expect(textKey('eCom/REV PAYPAL *Ab12')).toBe('ECOM REV PAYPAL AB12');
  });

  it.each([
    ['SAMPLE CAFE', 'SAMPLE CAFE', 1],
    ['SAMPLE STORE - NUGEGOD', 'SAMPLE STORE - NUGEGODA', 0.9],
    ['EXAMPLEHOST.COM', 'PURCHASE   EXAMPLEHOST.COM* AB12CD', 0.9],
  ])('scores %s vs %s at least %d', (a, b, min) => {
    expect(merchantSimilarity(a, b)).toBeGreaterThanOrEqual(min);
  });

  it.each([
    ['SAMPLE CAFE', 'OTHER GROCER'],
    ['', 'SAMPLE CAFE'],
    ['CAFE', 'SAMPLE CAFE AND BAKERY HOUSE'],
  ])('scores %s vs %s below 0.6', (a, b) => {
    expect(merchantSimilarity(a, b)).toBeLessThan(0.6);
  });

  it('is symmetric', () => {
    expect(merchantSimilarity('SAMPLE FOOD APP', 'SAMPLE FOOD DELIVERY')).toBe(
      merchantSimilarity('SAMPLE FOOD DELIVERY', 'SAMPLE FOOD APP'),
    );
  });
});

describe('ruleMatches', () => {
  it('matches description contains, case and spacing insensitive', () => {
    expect(ruleMatches(rule({ id: 'r' }), { ...kPerera, description: 'k  perera transfer' })).toBe(true);
  });

  it('honours the place scope', () => {
    expect(ruleMatches(rule({ id: 'r', accountId: 'combank' }), kPerera)).toBe(true);
    expect(ruleMatches(rule({ id: 'r', accountId: 'sampath' }), kPerera)).toBe(false);
  });

  it('honours direction', () => {
    expect(ruleMatches(rule({ id: 'r', direction: 'credit' }), kPerera)).toBe(false);
    expect(ruleMatches(rule({ id: 'r', direction: 'debit' }), kPerera)).toBe(true);
  });

  it('honours inclusive amount bounds on the absolute amount', () => {
    expect(
      ruleMatches(rule({ id: 'r', amountMinMinor: 1_500_000, amountMaxMinor: 1_500_000 }), kPerera),
    ).toBe(true);
    expect(ruleMatches(rule({ id: 'r', amountMinMinor: 1_500_001 }), kPerera)).toBe(false);
    expect(ruleMatches(rule({ id: 'r', amountMaxMinor: 1_499_999 }), kPerera)).toBe(false);
  });

  it('matches merchant rules only when the subject has a merchant', () => {
    const r = rule({ id: 'r', matchField: 'merchant', matchOp: 'equals', pattern: 'SAMPLE CAFE' });
    expect(ruleMatches(r, cafe)).toBe(true);
    expect(ruleMatches(r, kPerera)).toBe(false);
  });

  it('supports starts_with and equals', () => {
    expect(ruleMatches(rule({ id: 'r', matchOp: 'starts_with', pattern: 'K PER' }), kPerera)).toBe(true);
    expect(ruleMatches(rule({ id: 'r', matchOp: 'starts_with', pattern: 'PERERA' }), kPerera)).toBe(false);
    expect(ruleMatches(rule({ id: 'r', matchOp: 'equals', pattern: 'K PERERA X' }), kPerera)).toBe(false);
  });

  it('lets a transfer file only payments in its place’s currency', () => {
    const currencies = new Map([
      ['combank', 'LKR'],
      ['usd-savings', 'USD'],
      ['sampath', 'LKR'],
    ]);
    const transfer: RuleAction = { type: 'transfer', toAccountId: 'sampath' };
    const categorize: RuleAction = { type: 'categorize', categoryId: 'rent' };
    expect([
      actionFits(transfer, kPerera, currencies),
      actionFits(transfer, { ...kPerera, accountId: 'usd-savings' }, currencies),
      actionFits(categorize, { ...kPerera, accountId: 'usd-savings' }, currencies),
      // A place nobody knows the currency of is not refused here (the ledger still checks).
      actionFits(transfer, { ...kPerera, accountId: 'unknown' }, currencies),
      actionFits(transfer, { ...kPerera, accountId: null }, currencies),
    ]).toStrictEqual([true, false, true, true, true]);
  });

  it('never matches an inactive rule', () => {
    expect(ruleMatches(rule({ id: 'r', active: false }), kPerera)).toBe(false);
  });
});

describe('rule specificity order (§6.3)', () => {
  it('puts place-scoped before global, equals before starts_with before contains, longer first, newest first', () => {
    const rules = [
      rule({ id: 'global-contains-short', pattern: 'PERERA' }),
      rule({ id: 'global-contains-long', pattern: 'K PERERA' }),
      rule({ id: 'global-starts', matchOp: 'starts_with', pattern: 'K' }),
      rule({ id: 'global-equals', matchOp: 'equals', pattern: 'K PERERA' }),
      rule({ id: 'scoped-contains-old', accountId: 'combank', createdAt: '2026-10-01T00:00:00Z' }),
      rule({ id: 'scoped-contains-new', accountId: 'combank', createdAt: '2026-11-15T00:00:00Z' }),
    ];
    expect(rules.toSorted(compareRules).map((r) => r.id)).toStrictEqual([
      'scoped-contains-new',
      'scoped-contains-old',
      'global-equals',
      'global-starts',
      'global-contains-long',
      'global-contains-short',
    ]);
  });
});

describe('shared-bill templates', () => {
  const template: SharedBillTemplate = {
    id: 't1',
    name: 'Phone bill',
    matchPattern: 'SAMPLE TELCO',
    accountId: null,
    myCategoryId: 'phone',
    myWeight: 1,
    shares: [
      { personId: 'ama', weight: 1 },
      { personId: 'kamal', weight: 1 },
      { personId: 'nimal', weight: 1 },
    ],
    active: true,
  };

  it('matches debits whose merchant or description contains the pattern', () => {
    expect(templateMatches(template, { ...cafe, merchant: 'SAMPLE TELCO PLC' })).toBe(true);
    expect(templateMatches(template, { ...kPerera, description: 'IB SAMPLE TELCO 0771234' })).toBe(true);
  });

  it('ignores credits, other places and inactive templates', () => {
    expect(templateMatches(template, { ...cafe, merchant: 'SAMPLE TELCO', direction: 'credit' })).toBe(false);
    expect(
      templateMatches({ ...template, accountId: 'sampath' }, { ...cafe, merchant: 'SAMPLE TELCO' }),
    ).toBe(false);
    expect(templateMatches({ ...template, active: false }, { ...cafe, merchant: 'SAMPLE TELCO' })).toBe(
      false,
    );
  });
});

describe('merchant history', () => {
  const groceries: RuleAction = { type: 'categorize', categoryId: 'groceries' };
  it('agrees only with at least three identical classifications', () => {
    expect(historyAgreement([groceries, groceries, groceries])).toStrictEqual(groceries);
    expect(historyAgreement([groceries, groceries])).toBeNull();
    expect(
      historyAgreement([groceries, groceries, { type: 'categorize', categoryId: 'shopping' }]),
    ).toBeNull();
  });

  it('compares splits regardless of share order', () => {
    const a: RuleAction = {
      type: 'split',
      categoryId: 'phone',
      myWeight: 1,
      shares: [
        { personId: 'ama', weight: 1 },
        { personId: 'kamal', weight: 1 },
      ],
    };
    const b: RuleAction = { ...a, shares: [...a.shares].toReversed() };
    expect(actionKey(a)).toBe(actionKey(b));
  });
});

describe('classify (§6.3 order)', () => {
  const rent: RuleAction = { type: 'categorize', categoryId: 'rent' };
  const empty = {
    rules: [],
    templates: [],
    history: new Map<string, RuleAction[]>(),
    placeCurrencies: new Map<string, string>(),
  };

  it('uses the most specific matching rule first', () => {
    const result = classify(kPerera, {
      ...empty,
      rules: [
        rule({ id: 'global', action: { type: 'categorize', categoryId: 'gifts' } }),
        rule({ id: 'scoped', accountId: 'combank', action: rent }),
      ],
    });
    expect(result).toMatchObject({ source: 'rule', ruleId: 'scoped', action: rent, confidence: 95 });
  });

  it('adds a tag rule on top of whatever classifies', () => {
    const result = classify(kPerera, {
      ...empty,
      rules: [
        rule({ id: 'tag', action: { type: 'tag', projectId: 'house' } }),
        rule({ id: 'cat', action: rent, createdAt: '2026-01-01T00:00:00Z' }),
      ],
    });
    expect(result).toMatchObject({
      source: 'rule',
      ruleId: 'cat',
      projectId: 'house',
      appliedRuleIds: ['cat', 'tag'],
    });
  });

  it('falls back to a shared-bill template, then merchant history', () => {
    const template: SharedBillTemplate = {
      id: 't1',
      name: 'Cafe',
      matchPattern: 'SAMPLE CAFE',
      accountId: null,
      myCategoryId: 'eating-out',
      myWeight: 1,
      shares: [{ personId: 'ama', weight: 1 }],
      active: true,
    };
    expect(classify(cafe, { ...empty, templates: [template] })).toMatchObject({
      source: 'template',
      templateId: 't1',
      action: {
        type: 'split',
        categoryId: 'eating-out',
        myWeight: 1,
        shares: [{ personId: 'ama', weight: 1 }],
      },
    });
    const eatingOut: RuleAction = { type: 'categorize', categoryId: 'eating-out' };
    expect(
      classify(cafe, { ...empty, history: new Map([['SAMPLE CAFE', [eatingOut, eatingOut, eatingOut]]]) }),
    ).toMatchObject({ source: 'history', action: eatingOut, confidence: 80 });
  });

  it('never files a transfer into a place that holds another currency', () => {
    // A merchant transfer rule is unscoped (D-049): the same merchant on a USD account must not
    // be moved, amount unchanged, into an LKR place. The question stays open instead.
    const toWallet = rule({
      id: 'to-wallet',
      matchField: 'merchant',
      matchOp: 'equals',
      pattern: 'SAMPLE CAFE',
      action: { type: 'transfer', toAccountId: 'wallet' },
    });
    const placeCurrencies = new Map([
      ['combank', 'LKR'],
      ['usd-savings', 'USD'],
      ['wallet', 'LKR'],
    ]);
    const context = { ...empty, rules: [toWallet], placeCurrencies };
    // Merchant history is not scoped to a place either: the same holds for an agreed transfer.
    const moved: RuleAction = { type: 'transfer', toAccountId: 'wallet' };
    const history = { ...empty, placeCurrencies, history: new Map([['SAMPLE CAFE', [moved, moved, moved]]]) };
    expect([
      classify(cafe, context).source,
      classify({ ...cafe, accountId: 'usd-savings' }, context).source,
      classify(cafe, history).source,
      classify({ ...cafe, accountId: 'usd-savings' }, history).source,
    ]).toStrictEqual(['rule', 'none', 'history', 'none']);
  });

  it('returns none when nothing applies, keeping a tag', () => {
    expect(classify(cafe, empty)).toStrictEqual({ source: 'none', projectId: null, appliedRuleIds: [] });
    expect(
      classify(cafe, {
        ...empty,
        rules: [rule({ id: 'tag', pattern: 'SAMPLE', action: { type: 'tag', projectId: 'p' } })],
      }),
    ).toStrictEqual({ source: 'none', projectId: 'p', appliedRuleIds: ['tag'] });
  });
});

describe('deriveRule (§6.3)', () => {
  const rent: RuleAction = { type: 'categorize', categoryId: 'rent' };

  it('uses the merchant with equals and no place scope when there is a merchant', () => {
    expect(deriveRule(cafe, { type: 'categorize', categoryId: 'eating-out' })).toStrictEqual({
      accountId: null,
      matchField: 'merchant',
      matchOp: 'equals',
      pattern: 'SAMPLE CAFE',
      direction: 'debit',
      action: { type: 'categorize', categoryId: 'eating-out' },
    });
  });

  it('scopes bare-name descriptions to the place and strips volatile parts', () => {
    expect(deriveRule({ ...kPerera, description: 'K PERERA 0001234567 03/11/26' }, rent)).toStrictEqual({
      accountId: 'combank',
      matchField: 'description',
      matchOp: 'contains',
      pattern: 'K PERERA',
      direction: 'debit',
      action: rent,
    });
  });

  it('keeps a merchant transfer rule unscoped (a question group spans places) and takes direction from the sign', () => {
    expect(
      deriveRule({ ...cafe, direction: 'credit' }, { type: 'transfer', toAccountId: 'sampath' }),
    ).toMatchObject({
      accountId: null,
      direction: 'credit',
    });
  });

  it('refuses when nothing meaningful is left', () => {
    expect(deriveRule({ ...kPerera, description: '12345678 TO 31-10-2026' }, rent)).toBeNull();
    expect(deriveRule(kPerera, { type: 'tag', projectId: 'p' })).toBeNull();
  });

  it.each([
    ['IB CEFT CHGS K PERERA', 'IB CEFT CHGS K PERERA'],
    ['Fee:Service Charge01-10-2026 TO 31-10-2026', 'FEE SERVICE TO'],
    ['eCom PAYPAL                    12345678', 'ECOM PAYPAL'],
    ['REV 1112 PP *AB12CD SAMPLE SHOP', 'REV PP SAMPLE SHOP'],
  ])('strips digits, dates and references from %s', (input, expected) => {
    expect(stripVolatile(input)).toBe(expected);
  });
});

describe('ruleSummary', () => {
  const names = new Map([
    ['combank', 'ComBank'],
    ['rent', 'Rent'],
    ['phone', 'Phone & internet'],
    ['ama', 'Ama'],
    ['kamal', 'Kamal'],
    ['sampath', 'Sampath'],
    ['salary', 'Salary'],
    ['house', 'House build'],
  ]);

  it('reads like the contract example', () => {
    expect(ruleSummary(rule({ id: 'r', accountId: 'combank' }), names)).toBe(
      'Description contains "K PERERA" on ComBank -> Rent',
    );
  });

  it.each<[Partial<Rule>, string]>([
    [
      {
        matchField: 'merchant',
        matchOp: 'equals',
        pattern: 'SAMPLE CAFE',
        action: { type: 'categorize', categoryId: 'rent' },
      },
      'Merchant is "SAMPLE CAFE" -> Rent',
    ],
    [
      { matchOp: 'starts_with', action: { type: 'transfer', toAccountId: 'sampath' } },
      'Description starts with "K PERERA" -> Transfer to Sampath',
    ],
    [{ action: { type: 'person', personId: 'kamal' } }, 'Description contains "K PERERA" -> Kamal'],
    [
      { action: { type: 'income', incomeAccountId: 'salary' } },
      'Description contains "K PERERA" -> Income: Salary',
    ],
    [{ action: { type: 'tag', projectId: 'house' } }, 'Description contains "K PERERA" -> Tag: House build'],
    [
      {
        action: {
          type: 'split',
          categoryId: 'phone',
          myWeight: 1,
          shares: [
            { personId: 'ama', weight: 1 },
            { personId: 'kamal', weight: 1 },
          ],
        },
      },
      'Description contains "K PERERA" -> Phone & internet, split with Ama, Kamal',
    ],
    [
      { action: { type: 'categorize', categoryId: 'missing' } },
      'Description contains "K PERERA" -> (deleted place)',
    ],
  ])('summarises %j', (over, expected) => {
    expect(ruleSummary(rule({ id: 'r', ...over }), names)).toBe(expected);
  });
});
