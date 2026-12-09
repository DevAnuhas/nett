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
    ...over,
  };
}

function purchase(date: string, over: Partial<CyclePurchase> = {}): CyclePurchase {
  return { merchant: 'SAMPLE HOSTING', amount: { minor: 129_900, currency: 'LKR' }, date, ...over };
}

const WEEKLY = { cadence: 'weekly', amount: { minor: 50_000, currency: 'LKR' } } as const;

const dueDates = (charges: ConfirmedCharge[], purchases: CyclePurchase[] = [], w = window()) =>
  upcomingBills(charges, purchases, w).due.map((b) => b.dueOn);

describe('upcomingBills', () => {
  it('is empty without confirmed recurring charges', () => {
    expect(upcomingBills([], [], window())).toStrictEqual({ due: [], paidTodayMinor: 0 });
    expect(billsTotal([])).toBe(0);
  });

  it('counts a confirmed charge whose next estimate falls before the next payday', () => {
    expect(upcomingBills([charge()], [], window())).toStrictEqual({
      due: [
        { seriesId: 'series-hosting', merchant: 'SAMPLE HOSTING', dueOn: '2026-12-15', amountMinor: 129_900 },
      ],
      paidTodayMinor: 0,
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

    it('is never older than the cycle start (the next estimate still counts)', () => {
      expect(dueDates([charge({ nextExpected: '2026-11-24' })])).toStrictEqual(['2026-12-24']);
    });

    it('never counts twice with the next occurrence: the next estimate takes over when it comes', () => {
      const weekly = charge({ ...WEEKLY, nextExpected: '2026-12-01' });
      // On 3 Dec the late 1 Dec charge still counts beside the weeks to come.
      expect(dueDates([weekly], [], window({ today: '2026-12-03' }))).toStrictEqual([
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
      // On 8 Dec the 8 Dec estimate stands for the charge: the 1 Dec one no longer counts.
      expect(dueDates([weekly], [], window({ today: '2026-12-08' }))).toStrictEqual([
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });
  });

  describe('a bill already paid', () => {
    it('is not counted when its payment posted before today: it is in spending already', () => {
      const w = window({ today: '2026-12-14' });
      expect(upcomingBills([charge()], [purchase('2026-12-13')], w)).toStrictEqual({
        due: [],
        paidTodayMinor: 0,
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
        paidTodayMinor: 129_900,
      });
    });

    it('counts a payment made early today the same way', () => {
      const w = window({ today: '2026-12-14' });
      expect(upcomingBills([charge()], [purchase('2026-12-14')], w).paidTodayMinor).toBe(129_900);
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
        paidTodayMinor: 0,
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
