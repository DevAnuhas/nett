import { describe, expect, it } from 'vitest';
import { billsTotal, upcomingBills } from '../../src/planning/index.ts';
import type { BillWindow, ConfirmedCharge, CyclePurchase } from '../../src/planning/index.ts';

/** Cycle 25 Nov - 24 Dec, so the next payday is 25 Dec; today is 2 Dec. */
function window(over: Partial<BillWindow> = {}): BillWindow {
  return {
    today: '2026-12-02',
    nextPayday: '2026-12-25',
    cycleStart: '2026-11-25',
    currency: 'LKR',
    ...over,
  };
}

function charge(over: Partial<ConfirmedCharge> = {}): ConfirmedCharge {
  return {
    seriesId: 'series-hosting',
    merchant: 'SAMPLE HOSTING',
    amount: { minor: 129_900, currency: 'LKR' },
    cadence: 'monthly',
    nextExpected: '2026-12-15',
    lateSince: null,
    lastPaidId: null,
    ...over,
  };
}

function purchase(date: string, over: Partial<CyclePurchase> = {}): CyclePurchase {
  return {
    id: `purchase-${date}`,
    merchant: 'SAMPLE HOSTING',
    amount: { minor: 129_900, currency: 'LKR' },
    date,
    ...over,
  };
}

/** A series that missed its 28 Nov charge: detection no longer expects the next one. */
const lapsed = (over: Partial<ConfirmedCharge> = {}) =>
  charge({ nextExpected: null, lateSince: '2026-11-28', ...over });

const WEEKLY = { cadence: 'weekly', amount: { minor: 50_000, currency: 'LKR' } } as const;

const dueDates = (charges: ConfirmedCharge[], purchases: CyclePurchase[] = [], w = window()) =>
  upcomingBills(charges, purchases, w).due.map((b) => b.dueOn);

describe('upcomingBills', () => {
  it('is empty without confirmed recurring charges', () => {
    expect(upcomingBills([], [], window())).toStrictEqual({ due: [], paidTodayIds: [] });
    expect(billsTotal([])).toBe(0);
  });

  it('counts a confirmed charge whose next estimate falls before the next payday', () => {
    expect(upcomingBills([charge()], [], window())).toStrictEqual({
      due: [
        { seriesId: 'series-hosting', merchant: 'SAMPLE HOSTING', dueOn: '2026-12-15', amountMinor: 129_900 },
      ],
      paidTodayIds: [],
    });
  });

  it('counts a charge due today that has not posted', () => {
    expect(dueDates([charge({ nextExpected: '2026-12-02' })])).toStrictEqual(['2026-12-02']);
  });

  it('counts a charge due the day before payday', () => {
    expect(dueDates([charge({ nextExpected: '2026-12-24' })])).toStrictEqual(['2026-12-24']);
  });

  it('leaves out a charge due on payday itself: the new pay covers it', () => {
    expect(dueDates([charge({ nextExpected: '2026-12-25' })])).toStrictEqual([]);
  });

  it('leaves out a charge estimated after the next payday', () => {
    expect(dueDates([charge({ nextExpected: '2027-01-03' })])).toStrictEqual([]);
  });

  it('leaves out a series detection no longer sees (no next estimate)', () => {
    expect(dueDates([charge({ nextExpected: null })])).toStrictEqual([]);
  });

  it('leaves out a charge in another currency', () => {
    expect(dueDates([charge({ amount: { minor: 1500, currency: 'USD' } })])).toStrictEqual([]);
  });

  describe('a late bill (its estimate has passed)', () => {
    it('counts while it is unpaid: two days late', () => {
      expect(dueDates([charge({ nextExpected: '2026-11-30' })])).toStrictEqual(['2026-11-30']);
    });

    it('stops counting once a payment posts, on or after its estimate', () => {
      expect(dueDates([charge({ nextExpected: '2026-11-30' })], [purchase('2026-12-01')])).toStrictEqual([]);
      expect(dueDates([charge({ nextExpected: '2026-11-30' })], [purchase('2026-11-29')])).toStrictEqual([]);
    });

    it('is never older than the cycle start: a charge due before this payday belongs to the last one', () => {
      const w = window({ today: '2026-12-02', cycleStart: '2026-12-01', nextPayday: '2027-01-01' });
      expect(dueDates([charge({ nextExpected: '2026-11-30' })], [], w)).toStrictEqual(['2026-12-30']);
    });

    it('counts a weekly charge a day late beside the weeks to come (within its tolerance)', () => {
      const weekly = charge({ ...WEEKLY, nextExpected: '2026-12-01' });
      expect(dueDates([weekly], [], window({ today: '2026-12-02' }))).toStrictEqual([
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });
  });

  describe('a series that missed a charge (lapsed past its tolerance)', () => {
    it('counts the missed charge while it is unpaid: four days late', () => {
      expect(dueDates([lapsed()])).toStrictEqual(['2026-11-28']);
    });

    it('still counts it twenty days late', () => {
      expect(dueDates([lapsed()], [], window({ today: '2026-12-18' }))).toStrictEqual(['2026-11-28']);
    });

    it('counts it up to the day the following charge was due, then reads the series as stopped', () => {
      expect(
        dueDates([lapsed()], [], window({ today: '2026-12-28', nextPayday: '2026-12-29' })),
      ).toStrictEqual(['2026-11-28']);
      expect(
        dueDates([lapsed()], [], window({ today: '2026-12-29', nextPayday: '2026-12-30' })),
      ).toStrictEqual([]);
    });

    it('never counts a lapsed series’ later charges, only the one it missed', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-26' });
      expect(dueDates([weekly], [], window({ today: '2026-12-02' }))).toStrictEqual(['2026-11-26']);
      expect(dueDates([weekly], [], window({ today: '2026-12-04' }))).toStrictEqual([]);
    });

    it('stops counting from its payment: paid on an earlier day it is spending, paid today it counts once', () => {
      const w = window({ today: '2026-12-06' });
      expect(dueDates([lapsed()], [purchase('2026-12-05')], w)).toStrictEqual([]);
      expect(upcomingBills([lapsed()], [purchase('2026-12-06')], w)).toStrictEqual({
        due: [
          {
            seriesId: 'series-hosting',
            merchant: 'SAMPLE HOSTING',
            dueOn: '2026-11-28',
            amountMinor: 129_900,
          },
        ],
        paidTodayIds: ['purchase-2026-12-06'],
      });
    });

    it('is never older than the cycle start', () => {
      expect(dueDates([lapsed({ lateSince: '2026-11-20' })])).toStrictEqual([]);
    });

    it('is not settled by a payment of another amount (a price change: a known limit, D-129)', () => {
      const repriced = purchase('2026-12-01', { amount: { minor: 149_900, currency: 'LKR' } });
      expect(dueDates([lapsed()], [repriced])).toStrictEqual(['2026-11-28']);
    });
  });

  describe('a charge detection already saw paid today (a statement covering today)', () => {
    it('counts it as paid today, once, though detection has moved on to the next estimate', () => {
      const seen = charge({ nextExpected: '2027-01-02', lastPaidId: 'statement-today' });
      const today = purchase('2026-12-02', { id: 'statement-today' });
      expect(upcomingBills([seen], [today], window())).toStrictEqual({
        due: [
          {
            seriesId: 'series-hosting',
            merchant: 'SAMPLE HOSTING',
            dueOn: '2026-12-02',
            amountMinor: 129_900,
          },
        ],
        paidTodayIds: ['statement-today'],
      });
    });

    it('leaves it alone when that payment was on an earlier day: it is spending already', () => {
      const seen = charge({ nextExpected: '2027-01-01', lastPaidId: 'statement-yesterday' });
      const yesterday = purchase('2026-12-01', { id: 'statement-yesterday' });
      expect(upcomingBills([seen], [yesterday], window())).toStrictEqual({ due: [], paidTodayIds: [] });
    });
  });

  describe('a bill already paid', () => {
    it('is not counted when its payment posted before today: it is in spending already', () => {
      const w = window({ today: '2026-12-14' });
      expect(upcomingBills([charge()], [purchase('2026-12-13')], w)).toStrictEqual({
        due: [],
        paidTodayIds: [],
      });
      expect(dueDates([charge()], [purchase('2026-12-13', { merchant: 'Sample Hosting' })], w)).toStrictEqual(
        [],
      );
    });

    it('still counts on the day it is paid, and says what today’s payment was, so it is counted once', () => {
      const w = window({ today: '2026-12-15' });
      expect(upcomingBills([charge()], [purchase('2026-12-15')], w)).toStrictEqual({
        due: [
          {
            seriesId: 'series-hosting',
            merchant: 'SAMPLE HOSTING',
            dueOn: '2026-12-15',
            amountMinor: 129_900,
          },
        ],
        paidTodayIds: ['purchase-2026-12-15'],
      });
    });

    it('counts a payment made early today the same way', () => {
      const w = window({ today: '2026-12-14' });
      expect(upcomingBills([charge()], [purchase('2026-12-14')], w).paidTodayIds).toStrictEqual([
        'purchase-2026-12-14',
      ]);
      expect(dueDates([charge()], [purchase('2026-12-14')], w)).toStrictEqual(['2026-12-15']);
    });
  });

  it('still counts the charge when the purchase that looks like it is not the same charge', () => {
    const w = window({ today: '2026-12-14' });
    const otherAmount = purchase('2026-12-13', { amount: { minor: 99_900, currency: 'LKR' } });
    const otherMerchant = purchase('2026-12-13', { merchant: 'SAMPLE BOOKSHOP' });
    const noMerchant = purchase('2026-12-13', { merchant: null });
    const tooEarly = purchase('2026-12-05');
    for (const p of [otherAmount, otherMerchant, noMerchant, tooEarly]) {
      expect(upcomingBills([charge()], [p], w)).toStrictEqual({
        due: [
          {
            seriesId: 'series-hosting',
            merchant: 'SAMPLE HOSTING',
            dueOn: '2026-12-15',
            amountMinor: 129_900,
          },
        ],
        paidTodayIds: [],
      });
    }
  });

  it('never takes a purchase from before the cycle as this cycle’s payment', () => {
    const w = window({ today: '2026-11-26', cycleStart: '2026-11-25' });
    expect(dueDates([charge({ nextExpected: '2026-11-26' })], [purchase('2026-11-24')], w)).toStrictEqual([
      '2026-11-26',
    ]);
  });

  it('counts every weekly charge to the next payday, and one purchase pays only one of them', () => {
    const weekly = charge({ ...WEEKLY, nextExpected: '2026-12-03' });
    const w = window({ today: '2026-12-03' });
    expect(dueDates([weekly], [], w)).toStrictEqual(['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24']);
    const paidEarly = purchase('2026-12-02', { amount: { minor: 50_000, currency: 'LKR' } });
    expect(dueDates([weekly], [paidEarly], w)).toStrictEqual(['2026-12-10', '2026-12-17', '2026-12-24']);
  });

  it('reports every bill paid today by its payment', () => {
    const w = window({ today: '2026-12-15' });
    const streaming = charge({
      seriesId: 'b',
      merchant: 'SAMPLE STREAMING',
      amount: { minor: 250_000, currency: 'LKR' },
    });
    const paid = upcomingBills(
      [charge(), streaming],
      [
        purchase('2026-12-15', { id: 'hosting-today' }),
        purchase('2026-12-15', {
          id: 'streaming-today',
          merchant: 'SAMPLE STREAMING',
          amount: { minor: 250_000, currency: 'LKR' },
        }),
      ],
      w,
    );
    expect(paid.paidTodayIds).toStrictEqual(['hosting-today', 'streaming-today']);
    expect(billsTotal(paid.due)).toBe(379_900);
  });

  it('lets one purchase pay only one of two series with the same merchant and amount', () => {
    const w = window({ today: '2026-12-02' });
    const a = charge({ seriesId: 'a', nextExpected: '2026-12-02' });
    const b = charge({ seriesId: 'b', cadence: 'quarterly', nextExpected: '2026-12-03' });
    const paid = upcomingBills([a, b], [purchase('2026-12-01')], w).due.map((bill) => bill.seriesId);
    expect(paid).toStrictEqual(['b']);
  });

  it('uses only today as the window when payday is late', () => {
    const late = window({ today: '2026-12-27', nextPayday: '2026-12-28' });
    const due = dueDates(
      [charge({ nextExpected: '2026-12-27' }), charge({ seriesId: 'b', nextExpected: '2026-12-28' })],
      [],
      late,
    );
    expect(due).toStrictEqual(['2026-12-27']);
  });

  it('lists bills by due date and adds them up', () => {
    const { due } = upcomingBills(
      [
        charge({
          seriesId: 'b',
          merchant: 'SAMPLE STREAMING',
          nextExpected: '2026-12-20',
          amount: { minor: 250_000, currency: 'LKR' },
        }),
        charge(),
      ],
      [],
      window(),
    );
    expect(due.map((b) => b.merchant)).toStrictEqual(['SAMPLE HOSTING', 'SAMPLE STREAMING']);
    expect(billsTotal(due)).toBe(379_900);
  });
});
