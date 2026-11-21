import { describe, expect, it } from 'vitest';
import type { LineDraft, PlaceRef, TxnDraft } from '../../src/types.ts';
import {
  assertBalanced,
  assetSale,
  atmWithdrawal,
  cashGap,
  counterLines,
  feeCharge,
  fxPurchaseEstimate,
  income,
  LedgerError,
  openingBalance,
  ownTransfer,
  purchase,
  refund,
  rescaleLines,
  settlement,
  sumsByCurrency,
  walletPassThrough,
} from '../../src/ledger/drafts.ts';
import type { DraftMeta } from '../../src/ledger/drafts.ts';

const byId = (accountId: string): PlaceRef => ({ by: 'id', accountId });
const COMBANK = byId('combank');
const SAMPATH = byId('sampath');
const EATING_OUT = byId('eating-out');
const PHONE = byId('phone');
const countMeta = { state: 'confirmed', source: 'manual', purchaseDate: '2026-11-29' } as const;
const meta: DraftMeta = {
  state: 'estimated',
  source: 'sms',
  purchaseDate: '2026-11-17',
  description: 'SAMPLE CAFE',
};

function lineSummary(draft: TxnDraft): [string, number][] {
  return draft.lines.map((l) => [l.place.by === 'id' ? l.place.accountId : `role:${l.place.role}`, l.amount]);
}

/** Wraps assertBalanced so `expect(...).toThrow` gets a function returning nothing. */
function balancing(lines: LineDraft[]): () => void {
  return () => {
    assertBalanced({ lines });
  };
}

function pair(amount: number, currency = 'LKR'): LineDraft[] {
  return [
    { place: COMBANK, amount, currency },
    { place: EATING_OUT, amount: -amount, currency },
  ];
}

describe('assertBalanced', () => {
  it('accepts lines that sum to zero per currency', () => {
    expect(balancing(pair(-85_000))).not.toThrow();
  });

  it('rejects fewer than two lines', () => {
    expect(balancing([])).toThrow(LedgerError);
    expect(balancing([{ place: COMBANK, amount: 0, currency: 'LKR' }])).toThrow(LedgerError);
  });

  it('rejects zero, fractional and unsafe amounts', () => {
    expect(balancing(pair(0))).toThrow(/zero/u);
    expect(balancing(pair(1.5))).toThrow(/safe integer/u);
    expect(balancing(pair(2 ** 60))).toThrow(/safe integer/u);
  });

  it('rejects an imbalance and names the currency and difference', () => {
    expect(
      balancing([
        { place: COMBANK, amount: -85_000, currency: 'LKR' },
        { place: EATING_OUT, amount: 84_999, currency: 'LKR' },
      ]),
    ).toThrow(/LKR.*-1/u);
  });

  it('balances each currency separately', () => {
    const lines: LineDraft[] = [
      { place: COMBANK, amount: -121_100, currency: 'LKR' },
      { place: { by: 'role', role: 'fx_clearing' }, amount: 121_100, currency: 'LKR' },
      { place: { by: 'role', role: 'fx_clearing' }, amount: -350, currency: 'USD' },
      { place: byId('usd-wallet'), amount: 350, currency: 'USD' },
    ];
    expect(balancing(lines)).not.toThrow();
    expect(sumsByCurrency(lines)).toStrictEqual(
      new Map([
        ['LKR', 0],
        ['USD', 0],
      ]),
    );
    expect(balancing(lines.slice(0, 3))).toThrow(/USD/u);
  });

  it('rejects invalid currency codes', () => {
    expect(balancing(pair(-1, 'lkr'))).toThrow(LedgerError);
  });
});

describe('counterLines', () => {
  it('puts the whole amount on a single place', () => {
    expect(counterLines({ kind: 'place', place: EATING_OUT }, 85_000, 'LKR')).toStrictEqual([
      { place: EATING_OUT, amount: 85_000, currency: 'LKR' },
    ]);
  });

  it('splits by weights with the owner first and drops zero shares', () => {
    const lines = counterLines(
      {
        kind: 'split',
        category: PHONE,
        myWeight: 1,
        shares: [
          { place: byId('ama'), weight: 1 },
          { place: byId('kamal'), weight: 1 },
          { place: byId('nimal'), weight: 1 },
        ],
      },
      100_001,
      'LKR',
    );
    expect(lines.map((l) => l.amount)).toStrictEqual([25_001, 25_000, 25_000, 25_000]);
    const noMe = counterLines(
      { kind: 'split', category: PHONE, myWeight: 0, shares: [{ place: byId('ama'), weight: 1 }] },
      500,
      'LKR',
    );
    expect(noMe).toStrictEqual([{ place: byId('ama'), amount: 500, currency: 'LKR' }]);
  });

  it('rejects a zero total', () => {
    expect(() => counterLines({ kind: 'place', place: EATING_OUT }, 0, 'LKR')).toThrow(LedgerError);
  });
});

describe('event builders (ARCHITECTURE.md §3.3)', () => {
  it('card purchase Rs 850', () => {
    const d = purchase({
      meta,
      from: { place: COMBANK },
      amount: 85_000,
      currency: 'LKR',
      counter: { kind: 'place', place: EATING_OUT },
    });
    expect(d.kind).toBe('purchase');
    expect(lineSummary(d)).toStrictEqual([
      ['combank', -85_000],
      ['eating-out', 85_000],
    ]);
  });

  it('own transfer 50,000 and its fee as a separate transaction', () => {
    const t = ownTransfer({
      meta,
      from: { place: COMBANK, statementRowSeq: 3 },
      to: { place: SAMPATH },
      amount: 5_000_000,
      currency: 'LKR',
    });
    expect(t.kind).toBe('transfer');
    expect(lineSummary(t)).toStrictEqual([
      ['combank', -5_000_000],
      ['sampath', 5_000_000],
    ]);
    expect(t.lines[0]?.statementRowSeq).toBe(3);
    const f = feeCharge({ meta, from: { place: COMBANK }, amount: 2500, currency: 'LKR' });
    expect(f.kind).toBe('fee');
    expect(lineSummary(f)).toStrictEqual([
      ['combank', -2500],
      ['role:bank_fees', 2500],
    ]);
  });

  it('withdrawal at an ATM: 5,030 including a 30 fee', () => {
    const d = atmWithdrawal({
      meta,
      from: { place: SAMPATH },
      amount: 503_000,
      feeMinor: 3000,
      currency: 'LKR',
    });
    expect(d.kind).toBe('atm_withdrawal');
    expect(lineSummary(d)).toStrictEqual([
      ['sampath', -503_000],
      ['role:cash_wallet', 500_000],
      ['role:bank_fees', 3000],
    ]);
  });

  it('withdrawal at an ATM without a folded fee has two lines', () => {
    const d = atmWithdrawal({
      meta,
      from: { place: COMBANK },
      amount: 500_000,
      feeMinor: 0,
      currency: 'LKR',
    });
    expect(lineSummary(d)).toStrictEqual([
      ['combank', -500_000],
      ['role:cash_wallet', 500_000],
    ]);
  });

  it('rejects an ATM fee that is not smaller than the amount', () => {
    expect(() =>
      atmWithdrawal({ meta, from: { place: COMBANK }, amount: 500, feeMinor: 500, currency: 'LKR' }),
    ).toThrow(LedgerError);
    expect(() =>
      atmWithdrawal({ meta, from: { place: COMBANK }, amount: 500, feeMinor: -1, currency: 'LKR' }),
    ).toThrow(LedgerError);
  });

  it('shared bill 4,000 with three people', () => {
    const d = purchase({
      meta,
      from: { place: COMBANK },
      amount: 400_000,
      currency: 'LKR',
      counter: {
        kind: 'split',
        category: PHONE,
        myWeight: 1,
        shares: [
          { place: byId('ama'), weight: 1 },
          { place: byId('kamal'), weight: 1 },
          { place: byId('nimal'), weight: 1 },
        ],
      },
    });
    expect(d.kind).toBe('shared_bill');
    expect(lineSummary(d)).toStrictEqual([
      ['combank', -400_000],
      ['phone', 100_000],
      ['ama', 100_000],
      ['kamal', 100_000],
      ['nimal', 100_000],
    ]);
  });

  it('settlement both ways', () => {
    const paid = settlement({
      meta,
      account: { place: COMBANK },
      person: byId('kamal'),
      amount: 100_000,
      currency: 'LKR',
      direction: 'they_paid_me',
    });
    expect(paid.kind).toBe('settlement');
    expect(lineSummary(paid)).toStrictEqual([
      ['combank', 100_000],
      ['kamal', -100_000],
    ]);
    const repaid = settlement({
      meta,
      account: { place: COMBANK },
      person: byId('kamal'),
      amount: 100_000,
      currency: 'LKR',
      direction: 'i_paid_them',
    });
    expect(lineSummary(repaid)).toStrictEqual([
      ['combank', -100_000],
      ['kamal', 100_000],
    ]);
  });

  it('refund of 300 against the original category', () => {
    const d = refund({
      meta,
      to: { place: COMBANK },
      amount: 30_000,
      currency: 'LKR',
      counter: { kind: 'place', place: byId('shopping') },
    });
    expect(d.kind).toBe('refund');
    expect(lineSummary(d)).toStrictEqual([
      ['combank', 30_000],
      ['shopping', -30_000],
    ]);
  });

  it('refund split proportionally to the original counter lines', () => {
    const d = refund({
      meta,
      to: { place: COMBANK },
      amount: 1000,
      currency: 'LKR',
      counter: {
        kind: 'weighted',
        places: [
          { place: PHONE, weight: 1000 },
          { place: byId('ama'), weight: 3000 },
        ],
      },
    });
    expect(lineSummary(d)).toStrictEqual([
      ['combank', 1000],
      ['phone', -250],
      ['ama', -750],
    ]);
  });

  it('foreign card purchase: USD 3.50 estimate at 346 LKR/USD', () => {
    const d = fxPurchaseEstimate({
      meta,
      from: { place: COMBANK },
      original: { minor: 350, currency: 'USD' },
      ratePpm: 346_000_000,
      accountCurrency: 'LKR',
      counter: { kind: 'place', place: byId('subscriptions') },
    });
    expect(lineSummary(d)).toStrictEqual([
      ['combank', -121_100],
      ['subscriptions', 121_100],
    ]);
    expect(d.original).toStrictEqual({ minor: 350, currency: 'USD' });
    expect(d.fxRatePpm).toBe(346_000_000);
    expect(d.lines.every((l) => l.currency === 'LKR')).toBe(true);
  });

  it('wallet pass-through has four lines and the wallet nets to zero', () => {
    const d = walletPassThrough({
      meta,
      from: { place: SAMPATH },
      wallet: byId('paypal'),
      amount: -30_000,
      currency: 'LKR',
      counter: { kind: 'place', place: byId('shopping') },
    });
    expect(d.kind).toBe('purchase');
    expect(lineSummary(d)).toStrictEqual([
      ['sampath', -30_000],
      ['paypal', 30_000],
      ['paypal', -30_000],
      ['shopping', 30_000],
    ]);
  });

  it('wallet pass-through of money in (wallet refund)', () => {
    const d = walletPassThrough({
      meta,
      from: { place: SAMPATH },
      wallet: byId('paypal'),
      amount: 30_000,
      currency: 'LKR',
      counter: { kind: 'place', place: byId('shopping') },
    });
    expect(d.kind).toBe('refund');
    expect(lineSummary(d)).toStrictEqual([
      ['sampath', 30_000],
      ['paypal', -30_000],
      ['paypal', 30_000],
      ['shopping', -30_000],
    ]);
  });

  it('cash gap: positive goes to Cash, untracked', () => {
    const up = cashGap({ meta: countMeta, gapMinor: 120_000, currency: 'LKR' });
    expect(up?.kind).toBe('cash_gap');
    expect(up?.description).toBe('Cash, untracked');
    expect(lineSummary(up!)).toStrictEqual([
      ['role:cash_wallet', -120_000],
      ['role:cash_untracked', 120_000],
    ]);
  });

  it('cash gap: negative comes from Other income as Cash found; zero is no transaction', () => {
    const found = cashGap({ meta: countMeta, gapMinor: -5000, currency: 'LKR' });
    expect(lineSummary(found!)).toStrictEqual([
      ['role:cash_wallet', 5000],
      ['role:other_income', -5000],
    ]);
    expect(found?.description).toBe('Cash found');
    expect(cashGap({ meta: countMeta, gapMinor: 0, currency: 'LKR' })).toBeNull();
  });

  it('opening balance 12,000 (and negative, and zero)', () => {
    const d = openingBalance({ meta, place: { place: COMBANK }, amount: 1_200_000, currency: 'LKR' });
    expect(d?.kind).toBe('opening_balance');
    expect(lineSummary(d!)).toStrictEqual([
      ['combank', 1_200_000],
      ['role:opening_balances', -1_200_000],
    ]);
    expect(
      lineSummary(openingBalance({ meta, place: { place: COMBANK }, amount: -500, currency: 'LKR' })!),
    ).toStrictEqual([
      ['combank', -500],
      ['role:opening_balances', 500],
    ]);
    expect(openingBalance({ meta, place: { place: COMBANK }, amount: 0, currency: 'LKR' })).toBeNull();
  });

  it('salary and asset sale', () => {
    const s = income({
      meta,
      to: { place: COMBANK },
      source: byId('salary'),
      amount: 25_000_000,
      currency: 'LKR',
    });
    expect(s.kind).toBe('income');
    expect(lineSummary(s)).toStrictEqual([
      ['combank', 25_000_000],
      ['salary', -25_000_000],
    ]);
    const a = assetSale({ meta, to: { place: COMBANK }, amount: 30_000_000, currency: 'LKR' });
    expect(a.kind).toBe('asset_sale');
    expect(lineSummary(a)).toStrictEqual([
      ['combank', 30_000_000],
      ['role:asset_sales', -30_000_000],
    ]);
  });

  it('rejects non-positive amounts where a direction is implied', () => {
    expect(() =>
      purchase({
        meta,
        from: { place: COMBANK },
        amount: 0,
        currency: 'LKR',
        counter: { kind: 'place', place: EATING_OUT },
      }),
    ).toThrow(LedgerError);
    expect(() =>
      purchase({
        meta,
        from: { place: COMBANK },
        amount: -5,
        currency: 'LKR',
        counter: { kind: 'place', place: EATING_OUT },
      }),
    ).toThrow(LedgerError);
    expect(() =>
      ownTransfer({ meta, from: { place: COMBANK }, to: { place: COMBANK }, amount: 5, currency: 'LKR' }),
    ).toThrow(LedgerError);
  });

  it('carries metadata through', () => {
    const d = purchase({
      meta: {
        ...meta,
        merchant: 'SAMPLE CAFE',
        confidence: 80,
        ruleId: 'r1',
        projectId: 'p1',
        occurredAt: '2026-11-17T14:34:00+05:30',
      },
      from: { place: COMBANK, memo: 'card #1234' },
      amount: 85_000,
      currency: 'LKR',
      counter: { kind: 'place', place: EATING_OUT },
    });
    expect(d).toMatchObject({
      merchant: 'SAMPLE CAFE',
      confidence: 80,
      ruleId: 'r1',
      projectId: 'p1',
      state: 'estimated',
      source: 'sms',
    });
    expect(d.lines[0]?.memo).toBe('card #1234');
  });
});

describe('rescaleLines', () => {
  it('replaces one line and moves a single counter line with it', () => {
    const out = rescaleLines(
      [
        { amount: -121_100, currency: 'LKR' },
        { amount: 121_100, currency: 'LKR' },
      ],
      0,
      -120_450,
    );
    expect(out.map((l) => l.amount)).toStrictEqual([-120_450, 120_450]);
  });

  it('keeps proportions across a split and still balances', () => {
    const out = rescaleLines(
      [
        { amount: -400_000, currency: 'LKR' },
        { amount: 100_000, currency: 'LKR' },
        { amount: 100_000, currency: 'LKR' },
        { amount: 200_000, currency: 'LKR' },
      ],
      0,
      -400_001,
    );
    expect(out.map((l) => l.amount)).toStrictEqual([-400_001, 100_000, 100_000, 200_001]);
  });

  it('handles mixed-sign counter lines (wallet pass-through)', () => {
    const out = rescaleLines(
      [
        { amount: -121_100, currency: 'LKR' },
        { amount: 121_100, currency: 'LKR' },
        { amount: -121_100, currency: 'LKR' },
        { amount: 121_100, currency: 'LKR' },
      ],
      0,
      -125_000,
    );
    expect(out.map((l) => l.amount)).toStrictEqual([-125_000, 125_000, -125_000, 125_000]);
  });

  it('leaves other currencies alone and rejects sign flips', () => {
    expect(() =>
      rescaleLines(
        [
          { amount: -100, currency: 'LKR' },
          { amount: 100, currency: 'LKR' },
        ],
        0,
        100,
      ),
    ).toThrow(LedgerError);
    const out = rescaleLines(
      [
        { amount: -100, currency: 'LKR' },
        { amount: 100, currency: 'LKR' },
        { amount: 7, currency: 'USD' },
        { amount: -7, currency: 'USD' },
      ],
      0,
      -110,
    );
    expect(out.map((l) => l.amount)).toStrictEqual([-110, 110, 7, -7]);
  });
});
