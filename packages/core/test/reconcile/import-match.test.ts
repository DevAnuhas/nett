/** Import planner: matching estimates (step 7) and never-posted flags (step 11). */
import { describe, expect, it } from 'vitest';
import { planImport } from '../../src/reconcile/import-plan.ts';
import type { ImportPlan, ReconciledPlan } from '../../src/reconcile/import-types.ts';
import { matchEstimates, windowDistance } from '../../src/reconcile/matching.ts';
import { BANK, context, estimate, importInput, statement, UNASSIGNED } from './fixtures.ts';

function okOf(plan: ImportPlan): ReconciledPlan {
  if (plan.status !== 'reconciled') throw new Error(`expected reconciled: ${JSON.stringify(plan.hold)}`);
  return plan;
}

const verified = {
  hasReconciled: true,
  clearedTotal: 1_000_000,
  latestCheckpoint: { asOf: '2026-10-31', balance: 1_000_000 },
};

function cafeRow(seq: number, txnDate: string) {
  return { seq, txnDate, valueDate: null, amount: -85_000, description: 'SAMPLE CAFE', merchant: null };
}

describe('matching window', () => {
  it.each([
    ['2026-11-02', '2026-11-03', null, 1],
    ['2026-11-04', '2026-11-03', null, 1],
    ['2026-11-03', '2026-11-09', null, 6],
    ['2026-11-03', '2026-11-10', null, null],
    ['2026-11-03', '2026-11-12', '2026-11-04', 1],
    ['2026-11-05', '2026-11-03', null, null],
  ])('purchase %s, txnDate %s, valueDate %s -> %s', (p, txn, value, expected) => {
    expect(windowDistance(p, { txnDate: txn, valueDate: value })).toBe(expected);
  });

  it('prefers the closer date, then the better merchant, then the older estimate', () => {
    const a = estimate({ amount: -85_000, purchaseDate: '2026-11-01', merchant: 'OTHER PLACE' });
    const b = estimate({ amount: -85_000, purchaseDate: '2026-11-03', merchant: 'OTHER PLACE' });
    const c = estimate({ amount: -85_000, purchaseDate: '2026-11-03', merchant: 'SAMPLE CAFE' });
    const rows = [
      {
        seq: 0,
        txnDate: '2026-11-04',
        valueDate: null,
        amount: -85_000,
        description: 'PURCHASE SAMPLE CAFE',
        merchant: 'SAMPLE CAFE',
      },
    ];
    expect(matchEstimates(rows, [a, b, c], 'LKR').map((m) => m.line.lineId)).toStrictEqual([c.lineId]);
  });

  it('is one-to-one across rows and estimates', () => {
    const e1 = estimate({ amount: -85_000, purchaseDate: '2026-11-03' });
    const e2 = estimate({ amount: -85_000, purchaseDate: '2026-11-04' });
    const result = matchEstimates([cafeRow(0, '2026-11-04'), cafeRow(1, '2026-11-05')], [e1, e2], 'LKR');
    expect(result).toHaveLength(2);
    expect(new Set(result.map((m) => m.line.lineId)).size).toBe(2);
  });
});

describe('matching in the plan (step 7)', () => {
  const nov = statement(1_000_000, [
    { date: '2026-11-04', desc: 'PURCHASE   SAMPLE CAFE', amount: -85_000 },
    { date: '2026-11-18', desc: 'PURCHASE   EXAMPLEHOST.COM* AB12CD', amount: -120_450 },
  ]);

  it('confirms an SMS estimate without a duplicate', () => {
    const sms = estimate({ amount: -85_000, purchaseDate: '2026-11-03' });
    const plan = okOf(planImport(importInput(nov, { ledger: verified, pending: [sms] })));
    expect(plan.matches).toMatchObject([
      { rowSeq: 0, lineId: sms.lineId, outcome: 'matched', mode: 'exact', lineAmounts: [] },
    ]);
    expect(plan.rows.map((r) => r.outcome)).toStrictEqual(['matched', 'created']);
    expect(plan.created.map((t) => t.rowSeq)).toStrictEqual([1]);
    expect(plan.counts).toMatchObject({ matchedEstimates: 1, created: 1 });
  });

  it('replaces an FX estimate within 5 % and learns the rate', () => {
    const fx = estimate({
      amount: -121_100,
      purchaseDate: '2026-11-16',
      merchant: 'EXAMPLEHOST.COM',
      description: 'EXAMPLEHOST.COM* AB12CD +100****0000 US',
      original: { minor: 350, currency: 'USD' },
    });
    const plan = okOf(planImport(importInput(nov, { ledger: verified, pending: [fx] })));
    const [m] = plan.matches;
    expect(m).toMatchObject({ mode: 'fx', fxRatePpm: 344_142_857 });
    expect(m?.lineAmounts).toStrictEqual([
      { lineId: fx.lineId, amount: -120_450 },
      { lineId: `${fx.lineId}-counter`, amount: 120_450 },
    ]);
    expect(plan.learnedRates).toStrictEqual([
      { accountId: BANK, from: 'USD', to: 'LKR', ratePpm: 344_142_857, observedOn: '2026-11-18' },
    ]);
    expect(plan.counts.fxReplaced).toBe(1);
  });

  it('does not match an FX estimate beyond 5 % or with a different merchant', () => {
    const far = estimate({
      amount: -110_000,
      purchaseDate: '2026-11-16',
      merchant: 'EXAMPLEHOST.COM',
      original: { minor: 350, currency: 'USD' },
    });
    const other = estimate({
      amount: -121_000,
      purchaseDate: '2026-11-16',
      merchant: 'TOTALLY DIFFERENT',
      description: 'TOTALLY DIFFERENT',
      original: { minor: 350, currency: 'USD' },
    });
    const plan = okOf(planImport(importInput(nov, { ledger: verified, pending: [far, other] })));
    expect(plan.matches).toStrictEqual([]);
  });

  it('matches a same-merchant estimate with a different amount and asks (amount_mismatch)', () => {
    const tip = estimate({ amount: -80_000, purchaseDate: '2026-11-03' });
    const plan = okOf(planImport(importInput(nov, { ledger: verified, pending: [tip] })));
    expect(plan.matches[0]).toMatchObject({
      mode: 'mismatch',
      lineAmounts: [
        { lineId: tip.lineId, amount: -85_000 },
        { lineId: `${tip.lineId}-counter`, amount: 85_000 },
      ],
    });
    expect(plan.matches[0]?.question?.draft).toMatchObject({
      kind: 'amount_mismatch',
      urgent: true,
      dedupeKey: `txn:${tip.transactionId}:amount_mismatch`,
    });
  });

  it('joins a receipt on Unassigned payment', () => {
    const receipt = estimate({
      amount: -85_000,
      purchaseDate: '2026-11-03',
      accountId: UNASSIGNED,
      source: 'photo',
    });
    const plan = okOf(planImport(importInput(nov, { ledger: verified, pending: [receipt] })));
    expect(plan.matches[0]).toMatchObject({ outcome: 'joined', moveToPlace: true });
    expect(plan.rows[0]?.outcome).toBe('joined');
  });
});

describe('never posted (step 11)', () => {
  const nov = statement(1_000_000, [{ date: '2026-11-10', desc: 'PURCHASE   OTHER SHOP', amount: -20_000 }]);

  it('flags estimates in [periodStart - 1, periodEnd - 7] that matched nothing', () => {
    const inWindow = estimate({ amount: -85_000, purchaseDate: '2026-10-31' });
    const tooLate = estimate({ amount: -85_000, purchaseDate: '2026-11-24' });
    const tooEarly = estimate({ amount: -85_000, purchaseDate: '2026-10-30' });
    const plan = okOf(
      planImport(importInput(nov, { ledger: verified, pending: [inWindow, tooLate, tooEarly] })),
    );
    expect(plan.neverPosted.map((n) => n.transactionId)).toStrictEqual([inWindow.transactionId]);
    expect(plan.neverPosted[0]?.question.draft).toMatchObject({ kind: 'never_posted', urgent: true });
    expect(plan.counts.flaggedNeverPosted).toBe(1);
  });

  it('never re-flags an answered estimate, receipts on Unassigned, or estimates already in review', () => {
    const answered = estimate({ amount: -85_000, purchaseDate: '2026-11-05' });
    const receipt = estimate({ amount: -85_000, purchaseDate: '2026-11-05', accountId: UNASSIGNED });
    const review = estimate({ amount: -85_000, purchaseDate: '2026-11-05', state: 'needs_review' });
    const plan = okOf(
      planImport(
        importInput(nov, {
          ledger: verified,
          pending: [answered, receipt, review],
          neverPostedAnswered: new Set([answered.transactionId]),
        }),
      ),
    );
    expect(plan.neverPosted).toStrictEqual([]);
  });

  it('leaves a bank feed posting to the feed, never asking whether it posted', () => {
    const feed = estimate({ amount: -85_000, purchaseDate: '2026-11-05', feedBooked: true });
    const sms = estimate({ amount: -85_000, purchaseDate: '2026-11-05', feedBooked: false });
    const plan = okOf(planImport(importInput(nov, { ledger: verified, pending: [feed, sms] })));
    expect(plan.neverPosted.map((n) => n.transactionId)).toStrictEqual([sms.transactionId]);
  });

  it('points at a probable row that posted with a different amount', () => {
    const sms = estimate({
      amount: -18_000,
      purchaseDate: '2026-11-09',
      merchant: 'OTHER SHOP',
      description: 'OTHER SHOP',
    });
    const plan = okOf(
      planImport(
        importInput(nov, {
          ledger: verified,
          pending: [sms],
          rowClasses: [{ kind: 'card_purchase', merchant: 'OTHER SHOP', channel: 'pos' }],
        }),
      ),
    );
    const [flag] = plan.neverPosted;
    expect(flag?.question.draft.options[0]?.label).toBe("It's the Rs 200.00 row on 10 Nov");
    expect(flag?.question.contextRefs).toStrictEqual({ duplicateOfTransactionId: { kind: 'new', index: 0 } });
  });
});

/** An SMS credit estimate still waiting on its transfer_or_spend question. */
function aliasCredit(amount: number) {
  return estimate({
    amount,
    purchaseDate: '2026-11-20',
    merchant: null,
    description: 'DIGITAL BANKING DIVISION',
    kind: 'transfer',
    unclassified: true,
  });
}

/** The statement row that names Kamal. */
function kamalRow(amount: number) {
  return { date: '2026-11-21', desc: 'KAMAL SILVA', amount };
}

describe('payee alias on a row that confirms an estimate (§5.5, D-025)', () => {
  const kamal = { id: 'p-kamal', name: 'Kamal Silva', payeePatterns: ['KAMAL SILVA'], owedMinor: 0 };
  it('settles a person who owes at least the amount', () => {
    const plan = okOf(
      planImport(
        importInput(statement(1_000_000, [kamalRow(100_000)]), {
          ledger: verified,
          pending: [aliasCredit(100_000)],
          rowClasses: [{ kind: 'transfer', counterparty: 'KAMAL SILVA' }],
          context: context({ people: [{ ...kamal, owedMinor: 150_000 }] }),
        }),
      ),
    );
    expect(plan.matches[0]).toMatchObject({
      classification: { action: { type: 'person', personId: 'p-kamal' } },
      personCredit: null,
    });
  });

  it('settles what is owed and asks person_overpaid about the rest', () => {
    const plan = okOf(
      planImport(
        importInput(statement(1_000_000, [kamalRow(100_000)]), {
          ledger: verified,
          pending: [aliasCredit(100_000)],
          rowClasses: [{ kind: 'transfer', counterparty: 'KAMAL SILVA' }],
          context: context({ people: [{ ...kamal, owedMinor: 40_000 }] }),
        }),
      ),
    );
    expect(plan.matches[0]?.personCredit).toMatchObject({
      personId: 'p-kamal',
      settledMinor: 40_000,
      question: { draft: { kind: 'person_overpaid' } },
    });
    expect(plan.matches[0]?.classification).toBeNull();
  });

  it('counts a shared bill earlier in the same file before settling', () => {
    const plan = okOf(
      planImport(
        importInput(
          statement(1_000_000, [
            { date: '2026-11-15', desc: 'PURCHASE SAMPLE TELCO', amount: -200_000 },
            kamalRow(100_000),
          ]),
          {
            ledger: verified,
            pending: [aliasCredit(100_000)],
            rowClasses: [
              { kind: 'card_purchase', merchant: 'SAMPLE TELCO', channel: 'pos' },
              { kind: 'transfer', counterparty: 'KAMAL SILVA' },
            ],
            context: context({
              people: [kamal],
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
        ),
      ),
    );
    expect(plan.matches[0]).toMatchObject({
      rowSeq: 1,
      classification: { action: { type: 'person' } },
      personCredit: null,
    });
  });

  it('files money out to the named person, and leaves estimates nobody names alone', () => {
    const debit = estimate({
      amount: -50_000,
      purchaseDate: '2026-11-20',
      merchant: null,
      description: 'Funds transfer',
      kind: 'transfer',
      unclassified: true,
    });
    const plan = okOf(
      planImport(
        importInput(
          statement(1_000_000, [
            kamalRow(-50_000),
            { date: '2026-11-22', desc: 'SOMEONE ELSE', amount: 100_000 },
          ]),
          {
            ledger: verified,
            pending: [debit, aliasCredit(100_000)],
            rowClasses: [
              { kind: 'transfer', counterparty: 'KAMAL SILVA' },
              { kind: 'transfer', counterparty: 'SOMEONE ELSE' },
            ],
            context: context({ people: [kamal] }),
          },
        ),
      ),
    );
    expect(plan.matches.map((m) => [m.rowSeq, m.classification, m.personCredit])).toMatchObject([
      [0, { action: { type: 'person', personId: 'p-kamal' } }, null],
      [1, null, null],
    ]);
  });
});
