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

const dueDates = (charges: ConfirmedCharge[], purchases: CyclePurchase[] = [], w = window()) =>
  upcomingBills(charges, purchases, w).map((b) => b.dueOn);

describe('upcomingBills', () => {
  it('is empty without confirmed recurring charges', () => {
    expect(upcomingBills([], [], window())).toStrictEqual([]);
    expect(billsTotal([])).toBe(0);
  });

  it('counts a confirmed charge whose next estimate falls before the next payday', () => {
    expect(upcomingBills([charge()], [], window())).toStrictEqual([
      { seriesId: 'series-hosting', merchant: 'SAMPLE HOSTING', dueOn: '2026-12-15', amountMinor: 129_900 },
    ]);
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

  it('leaves out an estimate that has already passed: it is late or already in spending', () => {
    expect(dueDates([charge({ nextExpected: '2026-12-01' })])).toStrictEqual([]);
  });

  it('leaves out a charge in another currency', () => {
    expect(dueDates([charge({ amount: { minor: 1500, currency: 'USD' } })])).toStrictEqual([]);
  });

  it('leaves out a charge already paid this cycle (it is in spending), matched by merchant and amount', () => {
    const w = window({ today: '2026-12-14' });
    expect(dueDates([charge()], [purchase('2026-12-13')], w)).toStrictEqual([]);
    expect(dueDates([charge()], [purchase('2026-12-14', { merchant: 'Sample Hosting' })], w)).toStrictEqual(
      [],
    );
  });

  it('still counts the charge when the purchase that looks like it is not the same charge', () => {
    const w = window({ today: '2026-12-14' });
    const otherAmount = purchase('2026-12-13', { amount: { minor: 99_900, currency: 'LKR' } });
    const otherMerchant = purchase('2026-12-13', { merchant: 'SAMPLE BOOKSHOP' });
    const noMerchant = purchase('2026-12-13', { merchant: null });
    const tooEarly = purchase('2026-12-05');
    for (const p of [otherAmount, otherMerchant, noMerchant, tooEarly]) {
      expect(dueDates([charge()], [p], w)).toStrictEqual(['2026-12-15']);
    }
  });

  it('never takes a purchase from before the cycle as this cycle’s payment', () => {
    const w = window({ today: '2026-11-25', cycleStart: '2026-11-25' });
    expect(dueDates([charge({ nextExpected: '2026-11-25' })], [purchase('2026-11-24')], w)).toStrictEqual([
      '2026-11-25',
    ]);
  });

  it('counts every weekly charge to the next payday, and one purchase pays only one of them', () => {
    const weekly = charge({
      cadence: 'weekly',
      nextExpected: '2026-12-03',
      amount: { minor: 50_000, currency: 'LKR' },
    });
    expect(dueDates([weekly])).toStrictEqual(['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24']);
    const paidEarly = purchase('2026-12-02', { amount: { minor: 50_000, currency: 'LKR' } });
    expect(dueDates([weekly], [paidEarly])).toStrictEqual(['2026-12-10', '2026-12-17', '2026-12-24']);
  });

  it('counts the next weekly charge when the last estimate has just passed', () => {
    const weekly = charge({ cadence: 'weekly', nextExpected: '2026-12-01' });
    expect(dueDates([weekly])).toStrictEqual(['2026-12-08', '2026-12-15', '2026-12-22']);
  });

  it('uses only today as the window when payday is late', () => {
    const late = window({ today: '2026-12-27', nextPayday: '2026-12-28' });
    expect(
      dueDates(
        [charge({ nextExpected: '2026-12-27' }), charge({ seriesId: 'b', nextExpected: '2026-12-28' })],
        [],
        late,
      ),
    ).toStrictEqual(['2026-12-27']);
  });

  it('lists bills by due date and adds them up', () => {
    const bills = upcomingBills(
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
    expect(bills.map((b) => b.merchant)).toStrictEqual(['SAMPLE HOSTING', 'SAMPLE STREAMING']);
    expect(billsTotal(bills)).toBe(379_900);
  });
});
