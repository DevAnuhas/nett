/** Import planner: creating unmatched rows by class (ARCHITECTURE.md §5.2 steps 8-10). */
import { describe, expect, it } from 'vitest';
import { planImport } from '../../src/reconcile/import-plan.ts';
import type { ImportPlan, ImportPlanInput, ReconciledPlan } from '../../src/reconcile/import-types.ts';
import type { Rule, RowClass, TxnDraft } from '../../src/types.ts';
import { BANK, context, importInput, SAMPATH, statement } from './fixtures.ts';
import type { RowSpec } from './fixtures.ts';

function okOf(plan: ImportPlan): ReconciledPlan {
  if (plan.status !== 'reconciled') throw new Error(`expected reconciled: ${JSON.stringify(plan.hold)}`);
  return plan;
}

const verified = {
  hasReconciled: true,
  clearedTotal: 10_000_000,
  latestCheckpoint: { asOf: '2026-10-31', balance: 10_000_000 },
};

function run(specs: RowSpec[], over: Partial<ImportPlanInput> = {}): ReconciledPlan {
  const st = statement(10_000_000, specs);
  return okOf(
    planImport(
      importInput(st, {
        ledger: verified,
        rowClasses: specs.map((s): RowClass => s.cls ?? { kind: 'unknown' }),
        ...over,
      }),
    ),
  );
}

function lines(d: TxnDraft | undefined): [string, number][] {
  return (d?.lines ?? []).map((l) => [
    l.place.by === 'id' ? l.place.accountId : `role:${l.place.role}`,
    l.amount,
  ]);
}

describe('built-in classes', () => {
  it('posts fees to Bank fees and links fee_of to the transfer to the same payee', () => {
    const plan = run([
      {
        date: '2026-11-03',
        desc: 'K PERERA',
        amount: -1_500_000,
        cls: { kind: 'transfer', counterparty: 'K PERERA' },
      },
      {
        date: '2026-11-03',
        desc: 'IB CEFT CHGS K PERERA',
        amount: -2500,
        cls: { kind: 'fee', label: 'IB CEFT CHGS', relatedPayee: 'K PERERA' },
      },
    ]);
    expect(lines(plan.created[1]?.draft)).toStrictEqual([
      [BANK, -2500],
      ['role:bank_fees', 2500],
    ]);
    expect(plan.created[1]?.draft.kind).toBe('fee');
    expect(plan.links).toStrictEqual([
      { kind: 'fee_of', from: { kind: 'new', index: 1 }, to: { kind: 'new', index: 0 } },
    ]);
    expect(plan.counts.feeLines).toBe(1);
  });

  it('posts interest to Interest and a tax credit as negative tax', () => {
    const plan = run([
      { date: '2026-11-30', desc: 'INTEREST', amount: 12_345, cls: { kind: 'interest', label: 'INTEREST' } },
      {
        date: '2026-11-30',
        desc: 'ADV.INCOME TX CREDIT',
        amount: 500,
        cls: { kind: 'tax', label: 'ADV.INCOME TX', credit: true },
      },
      {
        date: '2026-11-30',
        desc: 'ADVANCE INCOME TAX',
        amount: -617,
        cls: { kind: 'tax', label: 'ADVANCE INCOME TAX', credit: false },
      },
    ]);
    expect(plan.created.map((t) => t.draft.kind)).toStrictEqual(['interest', 'tax', 'tax']);
    expect(plan.created.map((t) => lines(t.draft))).toStrictEqual([
      [
        [BANK, 12_345],
        ['role:interest', -12_345],
      ],
      [
        [BANK, 500],
        ['role:tax', -500],
      ],
      [
        [BANK, -617],
        ['role:tax', 617],
      ],
    ]);
  });

  it('splits a known folded ATM fee, asks once about an unknown remainder, honours learned no_fee', () => {
    const atm: RowClass = { kind: 'atm_withdrawal', location: 'ATM' };
    const plan = run(
      [
        { date: '2026-11-05', desc: 'ATM', amount: -503_000, cls: atm },
        { date: '2026-11-06', desc: 'ATM', amount: -504_500, cls: atm },
        { date: '2026-11-07', desc: 'ATM', amount: -502_000, cls: atm },
      ],
      {
        context: context({
          fees: {
            dispenseUnitMinor: 10_000,
            knownRemaindersMinor: [3000],
            learned: [{ remainderMinor: 2000, decision: 'no_fee' }],
          },
        }),
      },
    );
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -503_000],
      ['role:cash_wallet', 500_000],
      ['role:bank_fees', 3000],
    ]);
    expect(lines(plan.created[1]?.draft)).toStrictEqual([
      [BANK, -504_500],
      ['role:cash_wallet', 504_500],
    ]);
    expect(plan.created[1]?.questions[0]?.draft).toMatchObject({
      kind: 'fee_pattern',
      dedupeKey: 'fee_pattern:combank:atm_folded:4500',
    });
    expect(lines(plan.created[2]?.draft)).toStrictEqual([
      [BANK, -502_000],
      ['role:cash_wallet', 502_000],
    ]);
    expect(plan.counts.feesSplit).toBe(1);
  });

  it('takes cash deposits from the cash wallet', () => {
    const plan = run([
      {
        date: '2026-11-08',
        desc: 'DEPOSIT-CITY CRM1 BR',
        amount: 2_000_000,
        cls: { kind: 'cash_deposit', location: 'CITY' },
      },
    ]);
    expect(plan.created[0]?.draft.kind).toBe('cash_deposit');
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, 2_000_000],
      ['role:cash_wallet', -2_000_000],
    ]);
  });
});

describe('transfers (step e)', () => {
  it('pairs with a clearing line from another own place and resolves its question', () => {
    const plan = run(
      [
        {
          date: '2026-11-04',
          desc: 'TRANSFER',
          amount: 5_000_000,
          cls: { kind: 'transfer', counterparty: 'TRANSFER' },
        },
      ],
      {
        clearing: [
          {
            lineId: 'cl1',
            transactionId: 't-sampath',
            amount: 5_000_000,
            currency: 'LKR',
            date: '2026-11-02',
            otherPlaceId: SAMPATH,
            openQuestionIds: ['q1'],
          },
        ],
      },
    );
    expect(plan.pairings).toStrictEqual([
      {
        rowSeq: 0,
        lineId: 'cl1',
        transactionId: 't-sampath',
        resolveQuestionIds: ['q1'],
        postedDate: '2026-11-04',
      },
    ]);
    expect(plan.rows[0]?.outcome).toBe('paired');
    expect(plan.created).toStrictEqual([]);
    expect(plan.counts.transfersPaired).toBe(1);
  });

  it('does not pair outside ±3 days or with a different amount', () => {
    const plan = run(
      [
        {
          date: '2026-11-08',
          desc: 'TRANSFER',
          amount: 5_000_000,
          cls: { kind: 'transfer', counterparty: 'X' },
        },
      ],
      {
        clearing: [
          {
            lineId: 'a',
            transactionId: 't1',
            amount: 5_000_000,
            currency: 'LKR',
            date: '2026-11-04',
            otherPlaceId: SAMPATH,
            openQuestionIds: [],
          },
          {
            lineId: 'b',
            transactionId: 't2',
            amount: 4_999_999,
            currency: 'LKR',
            date: '2026-11-08',
            otherPlaceId: SAMPATH,
            openQuestionIds: [],
          },
        ],
      },
    );
    expect(plan.pairings).toStrictEqual([]);
  });

  it('sends a debit naming another own account to In transit', () => {
    const plan = run([
      {
        date: '2026-11-04',
        desc: 'IB CEFT 100000000001',
        amount: -5_000_000,
        cls: { kind: 'transfer', counterparty: '100000000001' },
      },
    ]);
    expect(plan.created[0]?.draft.kind).toBe('transfer');
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -5_000_000],
      ['role:in_transit', 5_000_000],
    ]);
    expect(plan.created[0]?.questions).toStrictEqual([]);
  });

  it('asks about a bare name and parks it on Unidentified', () => {
    const plan = run([
      {
        date: '2026-11-03',
        desc: 'K PERERA',
        amount: -1_500_000,
        cls: { kind: 'transfer', counterparty: 'K PERERA' },
      },
    ]);
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -1_500_000],
      ['role:unidentified', 1_500_000],
    ]);
    expect(plan.created[0]?.questions[0]?.draft).toMatchObject({
      kind: 'transfer_or_spend',
      prompt: 'Rs 15,000.00 to K PERERA on 3 Nov. What was it?',
      urgent: true,
    });
  });

  it('files the bare name by a rule instead of asking (J3)', () => {
    const rule: Rule = {
      id: 'rule-rent',
      accountId: BANK,
      matchField: 'description',
      matchOp: 'contains',
      pattern: 'K PERERA',
      direction: 'debit',
      amountMinMinor: null,
      amountMaxMinor: null,
      action: { type: 'categorize', categoryId: 'cat-rent' },
      active: true,
      createdAt: '2026-11-05T00:00:00Z',
    };
    const plan = run(
      [
        {
          date: '2026-12-03',
          desc: 'K PERERA',
          amount: -1_500_000,
          cls: { kind: 'transfer', counterparty: 'K PERERA' },
        },
      ],
      {
        context: context({
          classify: { rules: [rule], templates: [], history: new Map(), placeCurrencies: new Map() },
        }),
      },
    );
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -1_500_000],
      ['cat-rent', 1_500_000],
    ]);
    expect(plan.created[0]).toMatchObject({
      appliedRuleIds: ['rule-rent'],
      questions: [],
      draft: { ruleId: 'rule-rent', kind: 'purchase', confidence: 95 },
    });
  });
});

describe('people, income, refunds, wallets, templates', () => {
  const people = [{ id: 'p-kamal', name: 'Kamal', payeePatterns: ['KAMAL'], owedMinor: 100_000 }];

  it('settles what a person owes, and asks about an overpayment', () => {
    const plan = run(
      [
        {
          date: '2026-11-10',
          desc: 'KAMAL S',
          amount: 60_000,
          cls: { kind: 'transfer', counterparty: 'KAMAL S' },
        },
        {
          date: '2026-11-11',
          desc: 'KAMAL S',
          amount: 60_000,
          cls: { kind: 'transfer', counterparty: 'KAMAL S' },
        },
      ],
      { context: context({ people }) },
    );
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, 60_000],
      ['p-kamal', -60_000],
    ]);
    expect(lines(plan.created[1]?.draft)).toStrictEqual([
      [BANK, 60_000],
      ['p-kamal', -40_000],
      ['role:unidentified', -20_000],
    ]);
    expect(plan.created[1]?.questions[0]?.draft.kind).toBe('person_overpaid');
  });

  it('settles a debt created earlier in the same file (shared bill, then the repayment)', () => {
    const plan = run(
      [
        {
          date: '2026-11-05',
          desc: 'PURCHASE SAMPLE TELCO',
          amount: -200_000,
          cls: { kind: 'card_purchase', merchant: 'SAMPLE TELCO', channel: 'pos' },
        },
        {
          date: '2026-11-12',
          desc: 'TRANSFER KAMAL S',
          amount: 100_000,
          cls: { kind: 'transfer', counterparty: 'KAMAL S' },
        },
      ],
      {
        context: context({
          people: [{ id: 'p-kamal', name: 'Kamal', payeePatterns: ['KAMAL'], owedMinor: 0 }],
          classify: {
            rules: [],
            history: new Map(),
            placeCurrencies: new Map(),
            templates: [
              {
                id: 'tpl',
                name: 'Phone',
                matchPattern: 'SAMPLE TELCO',
                accountId: null,
                myCategoryId: 'cat-phone',
                myWeight: 1,
                shares: [{ personId: 'p-kamal', weight: 1 }],
                active: true,
              },
            ],
          },
        }),
      },
    );
    expect(lines(plan.created[1]?.draft)).toStrictEqual([
      [BANK, 100_000],
      ['p-kamal', -100_000],
    ]);
    expect(plan.created[1]?.questions).toStrictEqual([]);
  });

  it('asks about a credit of exactly what one person owes, with them as the best guess (D-025)', () => {
    const plan = run(
      [
        {
          date: '2026-11-10',
          desc: '0012345',
          amount: 100_000,
          cls: { kind: 'transfer', counterparty: '0012345' },
        },
      ],
      {
        context: context({
          people: [{ ...people[0]!, payeePatterns: [] }],
          pool: { ...context().pool, people: [{ id: 'p-kamal', name: 'Kamal', owesMeMinor: 0 }] },
        }),
      },
    );
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, 100_000],
      ['role:unidentified', -100_000],
    ]);
    expect(plan.created[0]?.questions[0]?.draft.options[0]).toMatchObject({ label: 'Kamal paid me back' });
  });

  it('recognises income by payer pattern', () => {
    const plan = run(
      [
        {
          date: '2026-11-25',
          desc: 'SALARY SAMPLE EMPLOYER',
          amount: 25_000_000,
          cls: { kind: 'transfer', counterparty: 'SAMPLE EMPLOYER' },
        },
      ],
      {
        context: context({
          incomeProfiles: [
            {
              accountId: 'inc-salary',
              name: 'Salary',
              payerPattern: 'SAMPLE EMPLOYER',
              expectedMinor: null,
              expectedDay: null,
            },
          ],
        }),
      },
    );
    expect(plan.created[0]?.draft.kind).toBe('income');
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, 25_000_000],
      ['inc-salary', -25_000_000],
    ]);
  });

  it('links a reversal in the same file to its wallet purchase and posts it against the category', () => {
    const plan = run(
      [
        {
          date: '2026-11-12',
          desc: 'eCom PAYPAL 12345678',
          amount: -30_000,
          cls: { kind: 'wallet', wallet: 'PAYPAL', merchant: 'PAYPAL' },
        },
        {
          date: '2026-11-12',
          desc: 'eCom/REV PAYPAL 12345678',
          amount: 30_000,
          cls: { kind: 'reversal', merchant: 'PAYPAL' },
        },
      ],
      { wallets: new Map([['PAYPAL', 'wallet-paypal']]) },
    );
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -30_000],
      ['wallet-paypal', 30_000],
      ['wallet-paypal', -30_000],
      ['role:uncategorised', 30_000],
    ]);
    expect(plan.created[1]?.draft.kind).toBe('refund');
    expect(lines(plan.created[1]?.draft)).toStrictEqual([
      [BANK, 30_000],
      ['role:uncategorised', -30_000],
    ]);
    expect(plan.links).toStrictEqual([
      { kind: 'refund_of', from: { kind: 'new', index: 1 }, to: { kind: 'new', index: 0 } },
    ]);
  });

  it('links a refund to an existing purchase within 60 days', () => {
    const plan = run(
      [
        {
          date: '2026-11-20',
          desc: 'PUR REV SAMPLE SHOP',
          amount: 20_000,
          cls: { kind: 'reversal', merchant: 'SAMPLE SHOP' },
        },
      ],
      {
        recent: [
          {
            transactionId: 'orig',
            date: '2026-10-01',
            amount: -50_000,
            merchant: 'SAMPLE SHOP',
            description: 'SAMPLE SHOP',
            kind: 'purchase',
            counter: [{ accountId: 'cat-shopping', amount: 50_000 }],
            refundedMinor: 0,
          },
        ],
      },
    );
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, 20_000],
      ['cat-shopping', -20_000],
    ]);
    expect(plan.counts.refundsLinked).toBe(1);
  });

  it('falls back to Uncategorised + question when no original is found', () => {
    const plan = run([
      {
        date: '2026-11-20',
        desc: 'PUR REV UNKNOWN',
        amount: 20_000,
        cls: { kind: 'reversal', merchant: 'UNKNOWN SHOP' },
      },
    ]);
    expect(plan.created[0]?.questions[0]?.draft.kind).toBe('categorize');
    expect(plan.links).toStrictEqual([]);
  });

  it('splits a matching shared bill by its template (J5 shape)', () => {
    const plan = run(
      [
        {
          date: '2026-11-15',
          desc: 'SAMPLE TELCO PLC',
          amount: -400_000,
          cls: { kind: 'card_purchase', merchant: 'SAMPLE TELCO', channel: 'pos' },
        },
      ],
      {
        context: context({
          classify: {
            rules: [],
            history: new Map(),
            placeCurrencies: new Map(),
            templates: [
              {
                id: 'tpl',
                name: 'Phone',
                matchPattern: 'SAMPLE TELCO',
                accountId: null,
                myCategoryId: 'cat-phone',
                myWeight: 1,
                shares: [
                  { personId: 'p-ama', weight: 1 },
                  { personId: 'p-kamal', weight: 1 },
                  { personId: 'p-nimal', weight: 1 },
                ],
                active: true,
              },
            ],
          },
        }),
      },
    );
    expect(plan.created[0]).toMatchObject({ templateId: 'tpl', draft: { kind: 'shared_bill' } });
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -400_000],
      ['cat-phone', 100_000],
      ['p-ama', 100_000],
      ['p-kamal', 100_000],
      ['p-nimal', 100_000],
    ]);
  });

  it('asks with the most recent classification of the merchant as the best guess', () => {
    const plan = run(
      [
        {
          date: '2026-11-15',
          desc: 'PURCHASE SAMPLE CAFE',
          amount: -85_000,
          cls: { kind: 'card_purchase', merchant: 'SAMPLE CAFE', channel: 'pos' },
        },
      ],
      {
        context: context({
          classify: {
            rules: [],
            templates: [],
            history: new Map([['SAMPLE CAFE', [{ type: 'categorize', categoryId: 'cat-eating-out' }]]]),
            placeCurrencies: new Map(),
          },
        }),
      },
    );
    const q = plan.created[0]?.questions[0]?.draft;
    expect(q?.options[0]?.label).toBe('Eating out');
    expect(lines(plan.created[0]?.draft)).toStrictEqual([
      [BANK, -85_000],
      ['role:uncategorised', 85_000],
    ]);
  });
});

/** A person whose payee alias is their name in capitals, owing nothing. */
function aliasedPerson(id: string, name: string) {
  return { id, name, payeePatterns: [name.toUpperCase()], owedMinor: 0 };
}

/** Plans one row of money in; its lines and the question's options as [label, action type]. */
function asked(desc: string, amount: number, over: Partial<ImportPlanInput> = {}) {
  const plan = run(
    [{ date: '2026-11-10', desc, amount, cls: { kind: 'transfer', counterparty: desc } }],
    over,
  );
  const draft = plan.created[0]?.questions[0]?.draft;
  return {
    lines: lines(plan.created[0]?.draft),
    options: draft?.options.map((o) => [o.label, o.action.type]),
  };
}

describe('money in nobody could file: the question guesses (§6.1)', () => {
  it('guesses a sale for a one-off large credit, never Salary (the demo car sale)', () => {
    expect(asked('SAMPLE AUTO TRADERS', 185_000_000)).toStrictEqual({
      lines: [
        [BANK, 185_000_000],
        ['role:unidentified', -185_000_000],
      ],
      options: [
        ['Sold something (not income)', 'asset_sale'],
        ['Other income', 'income'],
        ['Transfer from Sampath', 'transfer'],
        ['Salary', 'income'],
        ['Something else', 'something_else'],
      ],
    });
  });

  it('guesses Other income for an ordinary unknown credit, a sale still on offer', () => {
    expect(asked('SAMPLE TRADERS', 2_500_000).options?.slice(0, 2)).toStrictEqual([
      ['Other income', 'income'],
      ['Sold something (not income)', 'asset_sale'],
    ]);
  });

  it('guesses the income sources whose payer pattern the description names when it names two', () => {
    const profile = { payerPattern: 'SAMPLE EMPLOYER', expectedMinor: null, expectedDay: null };
    const both = asked('SAMPLE EMPLOYER SAMPLE CLIENT', 185_000_000, {
      context: context({
        incomeProfiles: [
          { ...profile, accountId: 'inc-salary', name: 'Salary' },
          { ...profile, accountId: 'inc-fees', name: 'Consulting', payerPattern: 'SAMPLE CLIENT' },
        ],
      }),
    });
    expect(both.options?.slice(0, 3)).toStrictEqual([
      ['Salary', 'income'],
      ['Consulting', 'income'],
      ['Sold something (not income)', 'asset_sale'],
    ]);
  });

  it('guesses the own places a description names when it names two (no pairing on a guess)', () => {
    const wallet = {
      id: 'w-sample',
      name: 'Sample wallet',
      kind: 'wallet' as const,
      aliases: [{ kind: 'payee_pattern' as const, value: 'SAMPLE WALLET' }],
    };
    const ctx = context();
    const both = asked('TRANSFER 100000000001 SAMPLE WALLET', 2_500_000, {
      context: context({ ownPlaces: [...ctx.ownPlaces, wallet] }),
    });
    expect(both.options?.slice(0, 3)).toStrictEqual([
      ['Transfer from Sampath', 'transfer'],
      ['Transfer from Sample wallet', 'transfer'],
      ['Other income', 'income'],
    ]);
  });

  it('guesses the people a description names by alias when it names two (settles neither)', () => {
    const both = asked('AMA PERERA NIMAL FERNANDO', 2_500_000, {
      context: context({
        people: [aliasedPerson('p-ama', 'Ama Perera'), aliasedPerson('p-nimal', 'Nimal Fernando')],
      }),
    });
    expect(both).toMatchObject({
      lines: [
        [BANK, 2_500_000],
        ['role:unidentified', -2_500_000],
      ],
      options: [
        ['Ama Perera paid me back', 'person'],
        ['Nimal Fernando paid me back', 'person'],
        ['Other income', 'income'],
        ['Sold something (not income)', 'asset_sale'],
        ['Something else', 'something_else'],
      ],
    });
  });
});
