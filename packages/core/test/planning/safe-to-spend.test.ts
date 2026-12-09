import { describe, expect, it } from 'vitest';
import { assert, boolean, integer, property, record } from 'fast-check';
import {
  computeSafeToSpend,
  explainSafeToSpend,
  nextPaydayFor,
  spendableBalance,
  spendingMoneyAtStartOfDay,
  truncDiv,
} from '../../src/planning/index.ts';
import type {
  CycleSafeToSpend,
  SafeToSpendInput,
  SafeToSpendResult,
  SpendablePlace,
  TodaysTransaction,
} from '../../src/planning/index.ts';

/** Cycle 25 Nov - 24 Dec (next payday 25 Dec): pay Rs 250,000, savings Rs 50,000, set aside Rs 40,000. */
const cycle = {
  startsOn: '2026-11-25',
  endsOn: '2026-12-24',
  incomeMinor: 25_000_000,
  savingsMinor: 5_000_000,
  reservedMinor: 4_000_000,
};

function input(over: Partial<SafeToSpendInput> = {}): SafeToSpendInput {
  return {
    today: '2026-12-02',
    cycle,
    spentBeforeTodayMinor: 2_000_000,
    spentTodayMinor: 0,
    spendingMoneyMinor: 50_000_000,
    upcomingBillsMinor: 0,
    currency: 'LKR',
    hasAccounts: true,
    stalePayday: false,
    ...over,
  };
}

function withCycle(r: SafeToSpendResult): CycleSafeToSpend {
  if (r.state === 'no_payday') throw new Error('expected a cycle result');
  return r;
}

const run = (over: Partial<SafeToSpendInput> = {}) => withCycle(computeSafeToSpend(input(over)));
const explain = (over: Partial<SafeToSpendInput> = {}) =>
  explainSafeToSpend(computeSafeToSpend(input(over)), 'LKR');

interface Sample {
  income: number;
  savings: number;
  reserved: number;
  bills: number;
  before: number;
  today: number;
  money: number;
  known: boolean;
  day: number;
}

/** The §5.8 invariants for one random sample (cycle 25 Nov - 24 Dec, today in December). */
function invariantsHold(v: Sample): boolean {
  const r = withCycle(
    computeSafeToSpend({
      today: `2026-12-${String(v.day).padStart(2, '0')}`,
      cycle: { ...cycle, incomeMinor: v.income, savingsMinor: v.savings, reservedMinor: v.reserved },
      spentBeforeTodayMinor: v.before,
      spentTodayMinor: v.today,
      spendingMoneyMinor: v.known ? v.money : null,
      upcomingBillsMinor: v.bills,
      currency: 'LKR',
      hasAccounts: true,
      stalePayday: false,
    }),
  );
  const incomeLeft = v.income - v.savings - v.reserved - v.bills - v.before;
  const balanceLeft = v.known ? v.money - v.bills : null;
  const available = balanceLeft === null ? incomeLeft : Math.min(incomeLeft, balanceLeft);
  const days = r.daysLeft;
  const overRight =
    r.state === 'over_today'
      ? r.overByMinor === v.today - r.dailyBudgetMinor && r.todayMinor === 0
      : r.overByMinor === null;
  return (
    r.incomeLeftMinor === incomeLeft &&
    r.balanceLeftMinor === balanceLeft &&
    r.availableMinor === available &&
    days >= 1 &&
    Math.abs(r.dailyBudgetMinor * days) <= Math.abs(available) &&
    Math.abs(available - r.dailyBudgetMinor * days) < days * 100 &&
    r.dailyBudgetMinor % 100 === 0 &&
    r.todayMinor % 100 === 0 &&
    r.todayMinor >= 0 &&
    r.todayMinor <= Math.max(0, available) &&
    overRight &&
    r.remainingMinor === available - v.today &&
    (available > 0 || (r.state === 'used_up' && r.todayMinor === 0))
  );
}

describe('truncDiv', () => {
  it('rounds toward zero', () => {
    expect(truncDiv(7, 2)).toBe(3);
    expect(truncDiv(-7, 2)).toBe(-3);
    expect(truncDiv(-1, 30)).toBe(0);
  });
});

describe('nextPaydayFor', () => {
  it('is the day after the cycle ends', () => {
    expect(nextPaydayFor(cycle, '2026-12-02')).toBe('2026-12-25');
    expect(nextPaydayFor(cycle, '2026-12-24')).toBe('2026-12-25');
  });
  it('is tomorrow once payday is late, so the days left are one', () => {
    expect(nextPaydayFor(cycle, '2026-12-27')).toBe('2026-12-28');
  });
});

describe('computeSafeToSpend without a payday', () => {
  it('has no number at all: no 30-day share of the balance', () => {
    expect(computeSafeToSpend(input({ cycle: null }))).toStrictEqual({
      state: 'no_payday',
      hasAccounts: true,
      stale: false,
    });
    expect(computeSafeToSpend(input({ cycle: null, spendingMoneyMinor: 999_000_000 }))).toStrictEqual({
      state: 'no_payday',
      hasAccounts: true,
      stale: false,
    });
  });
  it('says whether the person has added any account yet', () => {
    expect(computeSafeToSpend(input({ cycle: null, hasAccounts: false }))).toStrictEqual({
      state: 'no_payday',
      hasAccounts: false,
      stale: false,
    });
  });
  it('says when a payday was seen, but too long ago to run on', () => {
    expect(computeSafeToSpend(input({ cycle: null, stalePayday: true }))).toStrictEqual({
      state: 'no_payday',
      hasAccounts: true,
      stale: true,
    });
  });
});

describe('computeSafeToSpend with a payday', () => {
  it('spreads the pay, less savings, set-asides, bills and spending, over the days to payday', () => {
    // income left = 250,000 - 50,000 - 40,000 - 12,000 - 20,000 = 128,000; 23 days (2-24 Dec)
    expect(run({ upcomingBillsMinor: 1_200_000, spentTodayMinor: 100_000 })).toStrictEqual({
      state: 'normal',
      endsOn: '2026-12-24',
      daysLeft: 23,
      incomeLeftMinor: 12_800_000,
      balanceLeftMinor: 48_800_000,
      availableMinor: 12_800_000,
      dailyBudgetMinor: 556_500,
      todayMinor: 456_500,
      overByMinor: null,
      remainingMinor: 12_700_000,
      upcomingBillsMinor: 1_200_000,
      limitedByBalance: false,
    });
  });

  it('takes the smaller of the two: the spending accounts when they hold less', () => {
    const r = run({ spendingMoneyMinor: 3_000_000, upcomingBillsMinor: 1_200_000 });
    expect([r.state, r.availableMinor, r.dailyBudgetMinor, r.limitedByBalance]).toStrictEqual([
      'limited_by_balance',
      1_800_000,
      78_200,
      true,
    ]);
  });

  it('takes the smaller of the two: what is left of the pay when the accounts hold more', () => {
    const r = run({ spendingMoneyMinor: 14_000_001 });
    expect([r.state, r.availableMinor, r.limitedByBalance]).toStrictEqual(['normal', 14_000_000, false]);
  });

  it('is not limited by the balance when both come to the same', () => {
    expect(run({ spendingMoneyMinor: 14_000_000 }).state).toBe('normal');
  });

  it('cuts the daily share down to whole rupees, never up to the nearest', () => {
    // 140,000.00 over 23 days = 6,086.9565... -> Rs 6,086 (not Rs 6,087)
    expect(run().dailyBudgetMinor).toBe(608_600);
  });

  it('keeps a daily share that comes out whole exactly', () => {
    expect(run({ spentBeforeTodayMinor: 2_200_000 }).dailyBudgetMinor).toBe(600_000);
  });

  it('cuts the same way in another currency’s units', () => {
    const r = run({
      cycle: { ...cycle, incomeMinor: 25_000_000, savingsMinor: 0, reservedMinor: 0 },
      spentBeforeTodayMinor: 0,
      spendingMoneyMinor: 99_999_999,
      currency: 'KWD',
    });
    // 25,000.000 over 23 days = 1,086.956... -> KWD 1,086.000
    expect(r.dailyBudgetMinor).toBe(1_086_000);
    expect(run({ currency: 'JPY' }).dailyBudgetMinor).toBe(608_695);
  });

  it('takes today’s spending off today’s share only, and shows what is left in whole rupees', () => {
    expect(run({ spentTodayMinor: 8600 }).todayMinor).toBe(600_000);
    expect(run({ spentTodayMinor: 85_050 }).todayMinor).toBe(523_500);
    expect(run({ spentTodayMinor: 85_050 }).dailyBudgetMinor).toBe(608_600);
  });

  it('reports overBy when today’s spending passes today’s share', () => {
    const r = run({ spentTodayMinor: 700_000 });
    expect([r.state, r.todayMinor, r.overByMinor, r.remainingMinor]).toStrictEqual([
      'over_today',
      0,
      91_400,
      13_300_000,
    ]);
  });

  it('has no overBy when spending exactly equals today’s share', () => {
    const r = run({ spentTodayMinor: 608_600 });
    expect([r.state, r.todayMinor, r.overByMinor]).toStrictEqual(['normal', 0, null]);
  });

  it('is used up when this pay is spent, and the negative remainder truncates toward zero', () => {
    // income left = 250,000 - 50,000 - 40,000 - 161,000 = -1,000.00; over 23 days -> -43.47 -> -43
    const r = run({ spentBeforeTodayMinor: 16_100_000 });
    expect([r.state, r.availableMinor, r.dailyBudgetMinor, r.todayMinor, r.overByMinor]).toStrictEqual([
      'used_up',
      -100_000,
      -4300,
      0,
      null,
    ]);
  });

  it('is used up when the bills due before payday take all the spending money', () => {
    const r = run({ spendingMoneyMinor: 500_000, upcomingBillsMinor: 1_200_000 });
    expect([r.state, r.balanceLeftMinor, r.todayMinor, r.limitedByBalance]).toStrictEqual([
      'used_up',
      -700_000,
      0,
      true,
    ]);
  });

  it('is used up at exactly zero', () => {
    expect(run({ spentBeforeTodayMinor: 16_000_000 }).state).toBe('used_up');
  });

  it('is used up when cards owe more than the spending accounts hold', () => {
    expect(run({ spendingMoneyMinor: -250_000 }).state).toBe('used_up');
  });

  it('uses the pay alone while no spending account’s balance is known (not zero, unknown)', () => {
    const r = run({ spendingMoneyMinor: null, upcomingBillsMinor: 1_200_000 });
    expect([r.state, r.balanceLeftMinor, r.availableMinor, r.limitedByBalance]).toStrictEqual([
      'normal',
      null,
      12_800_000,
      false,
    ]);
  });

  it('never counts a bill already paid twice: a paid bill is only in spending', () => {
    // The server leaves paid bills out of upcomingBills (bills.ts); spending already has them.
    const paid = run({ spentBeforeTodayMinor: 2_000_000 + 1_200_000, upcomingBillsMinor: 0 });
    const due = run({ spentBeforeTodayMinor: 2_000_000, upcomingBillsMinor: 1_200_000 });
    expect([paid.incomeLeftMinor, due.incomeLeftMinor]).toStrictEqual([12_800_000, 12_800_000]);
  });

  it('counts the first day of the cycle fully', () => {
    const r = run({ today: '2026-11-25', spentBeforeTodayMinor: 0 });
    expect([r.daysLeft, r.dailyBudgetMinor]).toStrictEqual([30, 533_300]);
  });

  it('has one day left on the cycle’s last day', () => {
    const r = run({ today: '2026-12-24' });
    expect([r.state, r.daysLeft, r.dailyBudgetMinor]).toStrictEqual(['normal', 1, 14_000_000]);
  });

  it('makes what is left today’s limit while payday is late', () => {
    const r = run({ today: '2026-12-27' });
    expect([r.state, r.daysLeft, r.todayMinor]).toStrictEqual(['payday_late', 1, 14_000_000]);
  });

  it('says over today rather than late when a late payday’s money is overspent today', () => {
    expect(run({ today: '2026-12-27', spentTodayMinor: 14_000_100 }).state).toBe('over_today');
  });

  it('holds its invariants for any inputs', () => {
    const minor = integer({ min: -1_000_000_000, max: 1_000_000_000 });
    const positive = integer({ min: 0, max: 1_000_000_000 });
    assert(
      property(
        record({
          income: positive,
          savings: positive,
          reserved: positive,
          bills: positive,
          before: minor,
          today: positive,
          money: minor,
          known: boolean(),
          day: integer({ min: 1, max: 31 }),
        }),
        invariantsHold,
      ),
    );
  });

  it('never rises when more is spent today', () => {
    assert(
      property(integer({ min: 0, max: 50_000_000 }), integer({ min: 0, max: 50_000_000 }), (a, b) => {
        expect(run({ spentTodayMinor: Math.max(a, b) }).todayMinor).toBeLessThanOrEqual(
          run({ spentTodayMinor: Math.min(a, b) }).todayMinor,
        );
      }),
    );
  });

  it('never rises when more bills are due', () => {
    assert(
      property(integer({ min: 0, max: 50_000_000 }), integer({ min: 0, max: 50_000_000 }), (a, b) => {
        expect(run({ upcomingBillsMinor: Math.max(a, b) }).todayMinor).toBeLessThanOrEqual(
          run({ upcomingBillsMinor: Math.min(a, b) }).todayMinor,
        );
      }),
    );
  });
});

function place(over: Partial<SpendablePlace>): SpendablePlace {
  return {
    id: 'bank',
    kind: 'bank',
    isSpendable: true,
    balanceKnown: true,
    balanceMinor: 0,
    ...over,
  };
}

/** One of today's spending transactions: what the person spent in it, and its lines on places. */
function spent(spentMinor: number, lines: [string, number][], wholeOutflow = false): TodaysTransaction {
  return {
    spentMinor,
    wholeOutflow,
    lines: lines.map(([placeId, amountMinor]) => ({ placeId, amountMinor })),
  };
}

describe('spendableBalance', () => {
  it('adds spending-money places and subtracts what is owed on cards; savings are left out', () => {
    expect(
      spendableBalance([
        place({ balanceMinor: 10_000_000 }),
        place({ isSpendable: false, balanceMinor: 50_000_000 }),
        place({ kind: 'cash', balanceMinor: 500_000 }),
        place({ kind: 'wallet', balanceMinor: 0 }),
        place({ kind: 'credit_card', isSpendable: false, balanceMinor: -2_500_000 }),
        place({ kind: 'credit_card', balanceMinor: 100_000 }),
        place({ kind: 'investment', balanceMinor: 99_000_000 }),
        place({ kind: 'person', balanceMinor: 99_000_000 }),
      ]),
    ).toBe(10_000_000 + 500_000 - 2_500_000);
  });
  it('can go negative when cards owe more than the accounts hold', () => {
    expect(
      spendableBalance([
        place({ balanceMinor: 100 }),
        place({ kind: 'credit_card', isSpendable: false, balanceMinor: -300 }),
      ]),
    ).toBe(-200);
  });
  it('leaves out a money place whose balance is not known (SMS movement only), however large', () => {
    expect(
      spendableBalance([
        place({ balanceMinor: 6_000_000 }),
        place({ balanceKnown: false, balanceMinor: 20_854_976 }),
        place({ balanceKnown: false, balanceMinor: -5_297_749 }),
      ]),
    ).toBe(6_000_000);
  });
  it('still subtracts what a card owes even when the card has no statement yet', () => {
    expect(
      spendableBalance([
        place({ balanceMinor: 6_000_000 }),
        place({ kind: 'credit_card', isSpendable: false, balanceKnown: false, balanceMinor: -1_000_000 }),
      ]),
    ).toBe(5_000_000);
  });
});

const bank = (balanceMinor: number) => place({ id: 'bank', balanceMinor });
const cash = (balanceMinor: number) => place({ id: 'cash', kind: 'cash', balanceMinor });
const card = (balanceMinor: number) =>
  place({ id: 'card', kind: 'credit_card', isSpendable: false, balanceMinor });
const savings = (balanceMinor: number) => place({ id: 'savings', isSpendable: false, balanceMinor });

/** Every order of the day's transactions: the facts are the same, so the answer must be. */
function everyOrder(txs: TodaysTransaction[]): TodaysTransaction[][] {
  if (txs.length <= 1) return [txs];
  const orders: TodaysTransaction[][] = [];
  for (const [i, tx] of txs.entries()) {
    for (const rest of everyOrder(txs.toSpliced(i, 1))) orders.push([tx, ...rest]);
  }
  return orders;
}

describe('spendingMoneyAtStartOfDay', () => {
  it('puts back today’s spending, so it comes off today’s share only once', () => {
    expect(
      spendingMoneyAtStartOfDay(
        [bank(9_000_000), card(-2_000_000)],
        [spent(1_000_000, [['bank', -1_000_000]]), spent(500_000, [['card', -500_000]])],
      ),
    ).toBe(10_000_000 - 1_500_000);
  });

  it('puts back only the fee of a transfer to savings: the money moved is not spending', () => {
    // 10,000.00 to savings with a 25.00 fee folded into the bank line
    const transfer = spent(2500, [
      ['bank', -1_002_500],
      ['savings', 1_000_000],
    ]);
    expect(spendingMoneyAtStartOfDay([bank(4_997_500), savings(1_000_000)], [transfer])).toBe(5_000_000);
  });

  it('counts an ATM withdrawal’s fee once: bank to cash moves money between counted places', () => {
    // 10,000.00 from the bank into cash with a 30.00 fee: only the fee is spending, and it went
    const atm = spent(3000, [
      ['bank', -1_003_000],
      ['cash', 1_000_000],
    ]);
    expect(spendingMoneyAtStartOfDay([bank(4_000_000), cash(1_000_000)], [atm])).toBe(5_000_000 + 3000);
  });

  it('puts back only the person’s own share of a payment split with a friend', () => {
    // 6,000.00 from the bank, 3,000.00 of it the friend's (they owe it back)
    const split = spent(300_000, [['bank', -600_000]]);
    expect(spendingMoneyAtStartOfDay([bank(1_000_000)], [split])).toBe(1_300_000);
  });

  it('puts back a bill paid today whole, as the bill counts it whole (split or project alike)', () => {
    const bill = spent(300_000, [['bank', -600_000]], true);
    expect(spendingMoneyAtStartOfDay([bank(1_000_000)], [bill])).toBe(1_600_000);
  });

  it('takes a refund back out: the money that came in today was not there at the start', () => {
    expect(spendingMoneyAtStartOfDay([bank(1_000_000)], [spent(-10_000, [['bank', 10_000]])])).toBe(990_000);
  });

  it('follows the same rules as the balance now: savings and unknown balances stay out', () => {
    expect(
      spendingMoneyAtStartOfDay(
        [
          bank(1_000_000),
          savings(5_000_000),
          place({ id: 'sms', balanceKnown: false, balanceMinor: -400_000 }),
        ],
        [spent(300_000, [['savings', -300_000]]), spent(400_000, [['sms', -400_000]])],
      ),
    ).toBe(1_000_000);
  });

  it('is unknown (null) while no spending bank account or wallet has a known balance', () => {
    expect(
      spendingMoneyAtStartOfDay(
        [
          place({ balanceKnown: false, balanceMinor: 3_000_000 }),
          cash(50_000),
          place({
            id: 'card',
            kind: 'credit_card',
            isSpendable: false,
            balanceKnown: false,
            balanceMinor: -100_000,
          }),
          savings(9_000_000),
        ],
        [],
      ),
    ).toBeNull();
    expect(spendingMoneyAtStartOfDay([], [])).toBeNull();
  });

  it('is known once one spending wallet has a known balance', () => {
    expect(
      spendingMoneyAtStartOfDay(
        [place({ id: 'wallet', kind: 'wallet', balanceMinor: 70_000 }), cash(50_000)],
        [],
      ),
    ).toBe(120_000);
  });

  it('treats a card payment that goes into credit as money leaving spending money, putting back only the fee', () => {
    // Rs 50,000 in the bank, Rs 3,000 owed on the card; Rs 10,000 paid to the card with a Rs 30 fee.
    expect(
      spendingMoneyAtStartOfDay(
        [bank(3_997_000), card(700_000)],
        [
          spent(3000, [
            ['bank', -1_003_000],
            ['card', 1_000_000],
          ]),
        ],
      ),
    ).toBe(4_000_000);
  });

  it('puts nothing back for the same card payment without a fee: nothing was spent', () => {
    expect(
      spendingMoneyAtStartOfDay(
        [bank(4_000_000), card(700_000)],
        [
          spent(0, [
            ['bank', -1_000_000],
            ['card', 1_000_000],
          ]),
        ],
      ),
    ).toBe(4_000_000);
  });

  it('puts back only the fee when a card is paid down to exactly nothing owed', () => {
    // owed Rs 3,000; paid Rs 3,000 with a Rs 30 fee
    expect(
      spendingMoneyAtStartOfDay(
        [bank(4_697_000), card(0)],
        [
          spent(3000, [
            ['bank', -303_000],
            ['card', 300_000],
          ]),
        ],
      ),
    ).toBe(4_697_000 + 3000);
  });

  it('puts back only the fee when a card already in credit is paid more', () => {
    // Rs 2,000 in credit before; Rs 10,000 more paid in with a Rs 30 fee
    expect(
      spendingMoneyAtStartOfDay(
        [bank(3_997_000), card(1_200_000)],
        [
          spent(3000, [
            ['bank', -1_003_000],
            ['card', 1_000_000],
          ]),
        ],
      ),
    ).toBe(3_997_000 + 3000);
  });

  it('counts a card that was in credit before today’s purchase as owing nothing', () => {
    expect(
      spendingMoneyAtStartOfDay([bank(1_000_000), card(-200_000)], [spent(300_000, [['card', -300_000]])]),
    ).toBe(1_000_000);
  });

  describe('a card with several lines today: each counts for what it did to the debt', () => {
    it('puts back only the debt two purchases made, not what the credit it held paid for', () => {
      // Rs 5,000 in credit at the start; Rs 3,000 and Rs 4,000 bought: Rs 2,000 owed now
      const purchases = [spent(300_000, [['card', -300_000]]), spent(400_000, [['card', -400_000]])];
      for (const today of everyOrder(purchases)) {
        expect(spendingMoneyAtStartOfDay([bank(1_000_000), card(-200_000)], today)).toBe(1_000_000);
      }
    });

    it('puts back a purchase and a payment’s fee when the payment clears the card, in either order', () => {
      // Rs 1,000 owed at the start; Rs 500 bought; Rs 1,500 paid in with a Rs 1 fee: Rs 0 owed now
      const day = [
        spent(50_000, [['card', -50_000]]),
        spent(100, [
          ['bank', -150_100],
          ['card', 150_000],
        ]),
      ];
      for (const today of everyOrder(day)) {
        expect(spendingMoneyAtStartOfDay([bank(849_900), card(0)], today)).toBe(900_000);
      }
    });

    it('keeps out only what is left in credit after a payment and two purchases, in any order', () => {
      // Rs 1,000 owed at the start; Rs 3,000 paid in; Rs 1,200 and Rs 500 bought: Rs 300 in credit now
      const day = [
        spent(0, [
          ['bank', -300_000],
          ['card', 300_000],
        ]),
        spent(120_000, [['card', -120_000]]),
        spent(50_000, [['card', -50_000]]),
      ];
      for (const today of everyOrder(day)) {
        // the start (Rs 9,000) less the Rs 300 that went into credit and is still there
        expect(spendingMoneyAtStartOfDay([bank(700_000), card(30_000)], today)).toBe(870_000);
      }
    });
  });

  describe('money that came in today with a fee: the fee counts once, in today’s spending', () => {
    it('from savings, the fee paid from savings', () => {
      const fromSavings = spent(100, [
        ['savings', -100_100],
        ['bank', 100_000],
      ]);
      expect(spendingMoneyAtStartOfDay([bank(1_100_000), savings(0)], [fromSavings])).toBe(1_100_000);
    });

    it('from a card’s credit, the fee paid from the credit', () => {
      // Rs 501 in credit at the start, all of it moved: Rs 500 to the bank and a Rs 1 fee
      const fromCredit = spent(100, [
        ['card', -50_100],
        ['bank', 50_000],
      ]);
      expect(spendingMoneyAtStartOfDay([bank(1_050_000), card(0)], [fromCredit])).toBe(1_050_000);
    });
  });
});

describe('explainSafeToSpend', () => {
  it('says why there is no number before the first payday, never asking for an account the person has', () => {
    expect(explainSafeToSpend({ state: 'no_payday', hasAccounts: true, stale: false }, 'LKR')).toBe(
      'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.',
    );
  });
  it('asks for an account only when there is none', () => {
    expect(explainSafeToSpend({ state: 'no_payday', hasAccounts: false, stale: false }, 'LKR')).toBe(
      'Add the account your pay lands in: once Nett sees a payday, it shares that pay, less bills and savings, over the days to the next one.',
    );
  });
  it('never tells someone Nett saw paid that no payday was seen: the last one is just too old', () => {
    expect(explainSafeToSpend({ state: 'no_payday', hasAccounts: true, stale: true }, 'LKR')).toBe(
      'No recent payday: once your next pay lands, Nett shares it, less bills and savings, over the days to the payday after.',
    );
  });
  it('explains a normal day', () => {
    expect(explain()).toBe(
      'Rs 6,086 a day until 24 Dec: Rs 140,000.00 left after savings and set-asides, over 23 days.',
    );
  });
  it('names the bills when some are due', () => {
    expect(explain({ upcomingBillsMinor: 1_200_000 })).toBe(
      'Rs 5,565 a day until 24 Dec: Rs 128,000.00 left after savings, set-asides and Rs 12,000.00 of bills, over 23 days.',
    );
  });
  it('says one day, not one days', () => {
    expect(explain({ today: '2026-12-24' })).toBe(
      'Rs 140,000 a day until 24 Dec: Rs 140,000.00 left after savings and set-asides, over 1 day.',
    );
  });
  it('explains a number held to the spending accounts', () => {
    expect(explain({ spendingMoneyMinor: 3_000_000, upcomingBillsMinor: 1_200_000 })).toBe(
      'Rs 782 a day until 24 Dec: your spending accounts hold Rs 18,000.00 after bills, less than this pay leaves, over 23 days.',
    );
  });
  it('explains an overspent day', () => {
    expect(explain({ spentTodayMinor: 700_000 })).toBe(
      'You are Rs 914.00 over today’s Rs 6,086; the rest of the cycle shrinks to cover it.',
    );
  });
  it('never promises a rest of the cycle on its last day, or once payday is late', () => {
    const lastDay = 'You are Rs 1.00 over today’s Rs 140,000, and this cycle has no days left to make it up.';
    expect(explain({ today: '2026-12-24', spentTodayMinor: 14_000_100 })).toBe(lastDay);
    expect(explain({ today: '2026-12-27', spentTodayMinor: 14_000_100 })).toBe(lastDay);
  });
  it('never says Rs 0 is left while payday is late and a little is', () => {
    // 0.50 left of the last cycle, one day left
    expect(explain({ today: '2026-12-27', spentBeforeTodayMinor: 15_999_950 })).toBe(
      'Payday is late: less than Rs 1 is left of the last cycle, so that is today’s limit until money comes in.',
    );
  });
  it('never says over today’s Rs 0: the share was less than a rupee', () => {
    // 20.00 left over 23 days is 0.86 a day, cut to 0; 5.00 spent today
    expect(explain({ spentBeforeTodayMinor: 15_998_000, spentTodayMinor: 500 })).toBe(
      'You are Rs 5.00 over today’s share, which was less than Rs 1; the rest of the cycle shrinks to cover it.',
    );
  });
  it('says less than a rupee a day, not Rs 0 a day, when a little is left', () => {
    // 20.00 left over 23 days is 0.86 a day, cut down to Rs 0
    expect(explain({ spentBeforeTodayMinor: 15_998_000 })).toBe(
      'Less than Rs 1 a day until 24 Dec: Rs 20.00 left after savings and set-asides, over 23 days.',
    );
  });
  it('explains a used-up pay', () => {
    expect(explain({ spentBeforeTodayMinor: 16_100_000 })).toBe(
      'This cycle’s money is used up: you are Rs 1,000.00 past it until the next payday.',
    );
    expect(explain({ spentBeforeTodayMinor: 16_000_000 })).toBe(
      'This cycle’s money is used up until the next payday.',
    );
  });
  it('explains spending accounts that the bills and cards use up', () => {
    expect(explain({ spendingMoneyMinor: 500_000, upcomingBillsMinor: 1_200_000 })).toBe(
      'Your spending accounts are used up: Rs 7,000.00 short after bills and card debts until the next payday.',
    );
    expect(explain({ spendingMoneyMinor: 1_200_000, upcomingBillsMinor: 1_200_000 })).toBe(
      'Your spending accounts are used up until the next payday.',
    );
  });
  it('explains a late payday', () => {
    expect(explain({ today: '2026-12-27' })).toBe(
      'Payday is late: Rs 140,000 is left of the last cycle, so that is today’s limit until money comes in.',
    );
  });
});
