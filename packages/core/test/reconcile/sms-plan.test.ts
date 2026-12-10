/** SMS planner (ARCHITECTURE.md §5.1). */
import { describe, expect, it } from 'vitest';
import { planSms } from '../../src/reconcile/sms-plan.ts';
import type { ActionableSms, SmsPlan, SmsPlanInput } from '../../src/reconcile/sms-types.ts';
import type { Rule, TxnDraft } from '../../src/types.ts';
import { BANK, context, estimate, SAMPATH, UNASSIGNED } from './fixtures.ts';

const purchase: ActionableSms = {
  type: 'card_purchase',
  account: { kind: 'card_last4', value: '1234' },
  merchantRaw: 'SAMPLE CAFE COLOMBO 05 LK',
  merchant: 'SAMPLE CAFE',
  country: 'LK',
  amount: { minor: 85_000, currency: 'LKR' },
  occurredAt: '2026-11-17T14:34:00+05:30',
  channel: 'card',
};

function smsInput(parsed: ActionableSms, over: Partial<SmsPlanInput> = {}): SmsPlanInput {
  return {
    parsed,
    bankCode: 'combank',
    bankName: 'ComBank',
    receivedAt: '2026-11-17T14:36:02+05:30',
    timeZone: 'Asia/Colombo',
    originalId: 'orig-1',
    place: { id: BANK, name: 'ComBank', kind: 'bank', currency: 'LKR', bankCode: 'combank' },
    routeCandidates: [{ id: BANK, name: 'ComBank' }],
    fxRatePpm: 346_000_000,
    joinCandidates: [],
    clearing: [],
    openAuths: [],
    recentPurchases: [],
    recentDeclines: [],
    context: context(),
    ...over,
  };
}

function lines(d: TxnDraft): [string, number][] {
  return d.lines.map((l) => [l.place.by === 'id' ? l.place.accountId : `role:${l.place.role}`, l.amount]);
}

function created(plan: SmsPlan): Extract<SmsPlan, { kind: 'create' }> {
  if (plan.kind !== 'create') throw new Error(`expected create, got ${plan.kind}`);
  return plan;
}

describe('card purchases', () => {
  it('becomes an estimated purchase on Uncategorised with a categorize question', () => {
    const plan = created(planSms(smsInput(purchase)));
    expect(plan.txn.draft).toMatchObject({
      kind: 'purchase',
      state: 'estimated',
      source: 'sms',
      purchaseDate: '2026-11-17',
      occurredAt: '2026-11-17T14:34:00+05:30',
      merchant: 'SAMPLE CAFE',
    });
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, -85_000],
      ['role:uncategorised', 85_000],
    ]);
    expect(plan.txn.questions[0]?.draft).toMatchObject({
      kind: 'categorize',
      prompt: 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?',
      urgent: false,
    });
  });

  it('is classified by merchant history (3 agreeing) without a question', () => {
    const eatingOut = { type: 'categorize', categoryId: 'cat-eating-out' } as const;
    const plan = created(
      planSms(
        smsInput(purchase, {
          context: context({
            classify: {
              rules: [],
              templates: [],
              history: new Map([['SAMPLE CAFE', [eatingOut, eatingOut, eatingOut]]]),
              placeCurrencies: new Map(),
            },
          }),
        }),
      ),
    );
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, -85_000],
      ['cat-eating-out', 85_000],
    ]);
    expect(plan.txn.questions).toStrictEqual([]);
    expect(plan.txn.draft.confidence).toBe(80);
  });

  it('converts a foreign amount at the given rate and keeps the original', () => {
    const plan = created(
      planSms(
        smsInput({
          ...purchase,
          merchantRaw: 'EXAMPLEHOST.COM* AB12CD +100****0000 US',
          merchant: 'EXAMPLEHOST.COM',
          amount: { minor: 350, currency: 'USD' },
        }),
      ),
    );
    expect(lines(plan.txn.draft)[0]).toStrictEqual([BANK, -121_100]);
    expect(plan.txn.draft).toMatchObject({
      original: { minor: 350, currency: 'USD' },
      fxRatePpm: 346_000_000,
    });
  });

  it('is ignored (the statement will bring it) when no rate is known', () => {
    expect(
      planSms(smsInput({ ...purchase, amount: { minor: 350, currency: 'EUR' } }, { fxRatePpm: null })),
    ).toStrictEqual({
      kind: 'ignored',
      reason: 'no_fx_rate',
    });
  });

  it('joins a pending receipt with the same amount in [P-1, P+2] instead of creating', () => {
    const receipt = estimate({
      amount: -85_000,
      purchaseDate: '2026-11-18',
      accountId: UNASSIGNED,
      source: 'photo',
      merchant: null,
    });
    const plan = planSms(smsInput(purchase, { joinCandidates: [receipt] }));
    expect(plan).toMatchObject({
      kind: 'join',
      transactionId: receipt.transactionId,
      lineId: receipt.lineId,
      moveToPlace: true,
      merchant: 'SAMPLE CAFE',
    });
  });

  it('does not join outside the window, with another amount, or with an incompatible merchant', () => {
    const late = estimate({ amount: -85_000, purchaseDate: '2026-11-20', accountId: UNASSIGNED });
    const other = estimate({ amount: -85_001, purchaseDate: '2026-11-17', accountId: UNASSIGNED });
    const shop = estimate({
      amount: -85_000,
      purchaseDate: '2026-11-17',
      accountId: UNASSIGNED,
      merchant: 'HARDWARE STORE',
    });
    expect(planSms(smsInput(purchase, { joinCandidates: [late, other, shop] })).kind).toBe('create');
  });

  it('links an earlier decline on another card (retry within 15 minutes)', () => {
    const plan = created(
      planSms(
        smsInput(purchase, {
          recentDeclines: [
            {
              eventId: 'ev-1',
              placeId: null,
              merchant: 'SAMPLE CAFE',
              amount: { minor: 85_000, currency: 'LKR' },
              occurredAt: '2026-11-17T14:25:00+05:30',
            },
            {
              eventId: 'ev-old',
              placeId: null,
              merchant: 'SAMPLE CAFE',
              amount: { minor: 85_000, currency: 'LKR' },
              occurredAt: '2026-11-17T14:00:00+05:30',
            },
          ],
        }),
      ),
    );
    expect(plan.linkDeclineEventIds).toStrictEqual(['ev-1']);
  });
});

describe('withdrawals at an ATM', () => {
  const atm: ActionableSms = {
    type: 'atm_withdrawal',
    account: { kind: 'account_suffix', value: '0001' },
    location: 'SAMPLE BRANCH',
    amount: { minor: 503_000, currency: 'LKR' },
    occurredAt: '2026-11-26T10:00:00+05:30',
    feeFolded: true,
  };
  const fees = { dispenseUnitMinor: 10_000, knownRemaindersMinor: [3000], learned: [] };

  it('fills the cash wallet and splits a known folded fee', () => {
    const plan = created(planSms(smsInput(atm, { context: context({ fees }) })));
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, -503_000],
      ['role:cash_wallet', 500_000],
      ['role:bank_fees', 3000],
    ]);
  });

  it('asks once about an unknown remainder and keeps it all as cash meanwhile', () => {
    const plan = created(
      planSms(
        smsInput({ ...atm, amount: { minor: 504_000, currency: 'LKR' } }, { context: context({ fees }) }),
      ),
    );
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, -504_000],
      ['role:cash_wallet', 504_000],
    ]);
    expect(plan.txn.questions[0]?.draft.dedupeKey).toBe('fee_pattern:combank:atm_folded:4000');
  });

  it('never splits when the bank does not fold the fee', () => {
    const plan = created(planSms(smsInput({ ...atm, feeFolded: false }, { context: context({ fees }) })));
    expect(lines(plan.txn.draft)).toHaveLength(2);
  });
});

describe('credits and transfers out', () => {
  const credit: ActionableSms = {
    type: 'account_credit',
    account: { kind: 'account_number', value: '8000000001' },
    amount: { minor: 500_000, currency: 'LKR' },
    occurredAt: '2026-11-21T20:57:00+05:30',
    channel: 'DIGITAL BANKING DIVISION',
  };

  const bestOf = (minor: number) =>
    created(planSms(smsInput({ ...credit, amount: { minor, currency: 'LKR' } }))).txn.questions[0]?.draft
      .options[0]?.action;

  it('asks about an unknown credit: a sale for a one-off, Other income otherwise, never Salary', () => {
    expect([bestOf(60_000_000), bestOf(500_000)]).toStrictEqual([
      { type: 'asset_sale' },
      { type: 'income', incomeAccountId: 'inc-other' },
    ]);
  });

  it('pairs with an outgoing transfer from another own place within 3 days', () => {
    const plan = planSms(
      smsInput(credit, {
        clearing: [
          {
            lineId: 'cl',
            transactionId: 't-out',
            amount: 500_000,
            currency: 'LKR',
            date: '2026-11-20',
            otherPlaceId: SAMPATH,
            openQuestionIds: ['q'],
          },
        ],
      }),
    );
    expect(plan).toStrictEqual({
      kind: 'pair',
      transactionId: 't-out',
      lineId: 'cl',
      resolveQuestionIds: ['q'],
    });
  });

  it('recognises income by its expected amount', () => {
    const salary = created(
      planSms(
        smsInput(credit, {
          context: context({
            incomeProfiles: [
              {
                accountId: 'inc-salary',
                name: 'Salary',
                payerPattern: null,
                expectedMinor: 520_000,
                expectedDay: null,
              },
            ],
          }),
        }),
      ),
    );
    expect(lines(salary.txn.draft)).toStrictEqual([
      [BANK, 500_000],
      ['inc-salary', -500_000],
    ]);
  });

  it('never settles a person on an exact amount: they are the best guess of the question (D-025)', () => {
    const kamal = { id: 'p-kamal', name: 'Kamal Silva' };
    const plan = created(
      planSms(
        smsInput(credit, {
          context: context({
            people: [{ ...kamal, payeePatterns: [], owedMinor: 500_000 }],
            pool: { ...context().pool, people: [{ ...kamal, owesMeMinor: 500_000 }] },
          }),
        }),
      ),
    );
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, 500_000],
      ['role:unidentified', -500_000],
    ]);
    expect(plan.txn.questions[0]?.draft.options[0]).toMatchObject({
      label: 'Kamal Silva paid me back',
      action: { type: 'person', personId: 'p-kamal' },
    });
  });

  it('offers both people when two owe exactly this amount', () => {
    const plan = created(
      planSms(
        smsInput(credit, {
          context: context({
            pool: {
              ...context().pool,
              people: [
                { id: 'p-ama', name: 'Ama Perera', owesMeMinor: 500_000 },
                { id: 'p-nimal', name: 'Nimal Fernando', owesMeMinor: 500_000 },
                { id: 'p-kamal', name: 'Kamal Silva', owesMeMinor: 0 },
              ],
            },
          }),
        }),
      ),
    );
    const labels = plan.txn.questions[0]?.draft.options.map((o) => o.label);
    expect(labels?.slice(0, 2)).toStrictEqual(['Ama Perera paid me back', 'Nimal Fernando paid me back']);
  });

  it('otherwise parks money in on Unidentified and asks', () => {
    const plan = created(planSms(smsInput(credit)));
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, 500_000],
      ['role:unidentified', -500_000],
    ]);
    expect(plan.txn.questions[0]?.draft).toMatchObject({
      kind: 'transfer_or_spend',
      prompt: 'Rs 5,000.00 into ComBank on 21 Nov. What was it?',
    });
  });

  it('files a transfer out by a rule on its reference', () => {
    const rule: Rule = {
      id: 'r1',
      accountId: BANK,
      matchField: 'description',
      matchOp: 'contains',
      pattern: 'K PERERA',
      direction: 'debit',
      amountMinMinor: null,
      amountMaxMinor: null,
      action: { type: 'categorize', categoryId: 'cat-rent' },
      active: true,
      createdAt: '2026-11-01T00:00:00Z',
    };
    const plan = created(
      planSms(
        smsInput(
          {
            type: 'transfer_out',
            account: { kind: 'account_suffix', value: '0001' },
            amount: { minor: 1_500_000, currency: 'LKR' },
            occurredAt: '2026-12-03T09:00:00+05:30',
            reference: 'K PERERA',
          },
          {
            context: context({
              classify: { rules: [rule], templates: [], history: new Map(), placeCurrencies: new Map() },
            }),
          },
        ),
      ),
    );
    expect(lines(plan.txn.draft)).toStrictEqual([
      [BANK, -1_500_000],
      ['cat-rent', 1_500_000],
    ]);
    expect(plan.txn.appliedRuleIds).toStrictEqual(['r1']);
  });
});

function auth(id: string, merchant: string, date: string) {
  return {
    transactionId: id,
    merchant,
    description: merchant,
    amount: { minor: 125_000, currency: 'LKR' },
    date,
    occurredAt: `${date}T12:00:00+05:30`,
  };
}

describe('declines and cancellations', () => {
  it('stores a decline and links the retry that already went through on another card', () => {
    const plan = planSms(
      smsInput(
        {
          type: 'declined',
          account: null,
          merchantRaw: 'SAMPLE FOOD DELIVERY 852 LK',
          merchant: 'SAMPLE FOOD DELIVERY',
          amount: { minor: 125_000, currency: 'LKR' },
          occurredAt: '2026-11-28T12:43:00+05:30',
        },
        {
          place: null,
          recentPurchases: [
            {
              transactionId: 't-retry',
              placeId: SAMPATH,
              merchant: 'SAMPLE FOOD DELIVERY',
              amount: { minor: 125_000, currency: 'LKR' },
              occurredAt: '2026-11-28T12:47:00+05:30',
            },
          ],
        },
      ),
    );
    expect(plan).toMatchObject({
      kind: 'event',
      event: { kind: 'declined', accountId: null, resolution: 'linked', linkedTransactionId: 't-retry' },
    });
  });

  const cancel: ActionableSms = {
    type: 'cancelled',
    account: { kind: 'card_last4', value: '1234' },
    merchantPrefix: 'SAMPLE FOOD DELIVERY',
  };

  it('voids the single open authorisation whose merchant starts with the prefix', () => {
    const plan = planSms(
      smsInput(cancel, {
        receivedAt: '2026-11-28T13:00:00+05:30',
        openAuths: [auth('a1', 'SAMPLE FOOD DELIVERY', '2026-11-28'), auth('a2', 'OTHER', '2026-11-28')],
      }),
    );
    expect(plan).toMatchObject({
      kind: 'event',
      voidTransactionId: 'a1',
      event: { resolution: 'voided', linkedTransactionId: 'a1' },
      question: null,
    });
  });

  it('asks when several (or none) match', () => {
    const several = planSms(
      smsInput(cancel, {
        receivedAt: '2026-11-28T13:00:00+05:30',
        openAuths: [
          auth('a1', 'SAMPLE FOOD DELIVERY', '2026-11-28'),
          auth('a2', 'SAMPLE FOOD DELIVERY', '2026-11-27'),
        ],
      }),
    );
    expect(several).toMatchObject({
      kind: 'event',
      voidTransactionId: null,
      event: { resolution: 'question' },
    });
    const none = planSms(
      smsInput(cancel, {
        receivedAt: '2026-11-28T13:00:00+05:30',
        openAuths: [auth('old', 'SAMPLE FOOD DELIVERY', '2026-11-10')],
      }),
    );
    expect(none).toMatchObject({
      kind: 'event',
      voidTransactionId: null,
      question: { draft: { kind: 'cancel_ambiguous', urgent: true } },
    });
  });
});

/** The actions a plan's question offers, or none. */
function offered(plan: ReturnType<typeof planSms>): unknown[] {
  return plan.kind === 'event' ? (plan.question?.draft.options.map((o) => o.action) ?? []) : [];
}

describe('a cancel whose merchant did not read (D-140)', () => {
  const unread: ActionableSms = {
    type: 'cancelled',
    account: { kind: 'card_last4', value: '1234' },
    merchantPrefix: '',
  };

  it('asks about the one open authorisation on its card, never voids it, and names no merchant', () => {
    const plan = planSms(
      smsInput(unread, {
        receivedAt: '2026-11-28T13:00:00+05:30',
        openAuths: [auth('a1', 'SAMPLE FOOD DELIVERY', '2026-11-28')],
      }),
    );
    expect(plan).toMatchObject({
      kind: 'event',
      voidTransactionId: null,
      event: { resolution: 'question', merchant: null },
      question: { draft: { kind: 'cancel_ambiguous' } },
    });
    expect(offered(plan)).toContainEqual({ type: 'void_transaction', transactionId: 'a1' });
  });
});

describe('routing', () => {
  it('asks route_account when the identifier matches no place', () => {
    const plan = planSms(smsInput(purchase, { place: null }));
    expect(plan).toMatchObject({
      kind: 'unrouted',
      question: {
        draft: { kind: 'route_account', dedupeKey: 'route:combank:card_last4:1234', urgent: true },
      },
    });
  });
});
