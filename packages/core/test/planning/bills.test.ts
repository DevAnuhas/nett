import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/planning/dates.ts';
import { billsReadFrom, billsTotal, upcomingBills } from '../../src/planning/index.ts';
import type { BillWindow, ConfirmedCharge, CyclePurchase } from '../../src/planning/index.ts';

/** Cycle 25 Nov - 24 Dec, so the next payday is 25 Dec; today is 2 Dec. */
function window(over: Partial<BillWindow> = {}): BillWindow {
  return {
    today: '2026-12-02',
    nextPayday: '2026-12-25',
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

/** Every weekly date from 5 Sep 2023 (a Tuesday) to before `until`: 170 of them before 2 Dec 2026. */
function weeksFrom2023(until: string): string[] {
  const dates: string[] = [];
  for (let date = '2023-09-05'; date < until; date = addDays(date, 7)) dates.push(date);
  return dates;
}

/** The weekly charge paid on each of these dates. */
const paidOn = (dates: string[]) =>
  dates.map((date) => purchase(date, { amount: { minor: 50_000, currency: 'LKR' } }));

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

    it('still counts when it was due before this payday: it was never paid from the last pay', () => {
      const w = window({ today: '2026-12-02', nextPayday: '2027-01-01' });
      expect(dueDates([charge({ nextExpected: '2026-11-30' })], [], w)).toStrictEqual([
        '2026-11-30',
        '2026-12-30',
      ]);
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
      // on 28 Dec the following charge is due too, before the 29 Dec payday: both count
      expect(
        dueDates([lapsed()], [], window({ today: '2026-12-28', nextPayday: '2026-12-29' })),
      ).toStrictEqual(['2026-11-28', '2026-12-28']);
      expect(
        dueDates([lapsed()], [], window({ today: '2026-12-29', nextPayday: '2026-12-30' })),
      ).toStrictEqual([]);
    });

    it('counts its coming charges beside the one it missed, until the following one was due (D-129)', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-26' });
      expect(dueDates([weekly], [], window({ today: '2026-12-02' }))).toStrictEqual([
        '2026-11-26',
        '2026-12-03',
        '2026-12-10',
        '2026-12-17',
        '2026-12-24',
      ]);
      // 3 Dec passed with nothing paid: the series reads as stopped, and none of it counts
      expect(dueDates([weekly], [], window({ today: '2026-12-04' }))).toStrictEqual([]);
    });

    it('counts the same coming charges once the missed one is paid, and that one no more', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const w = window({ today: '2026-11-29', nextPayday: '2026-12-10' });
      expect(dueDates([weekly], [], w)).toStrictEqual(['2026-11-24', '2026-12-01', '2026-12-08']);
      // paid yesterday: it is spending; the coming two still count
      expect(dueDates([weekly], paidOn(['2026-11-28']), w)).toStrictEqual(['2026-12-01', '2026-12-08']);
      // paid today: it counts once, as the bill, and its payment leaves today's spending
      expect(upcomingBills([weekly], paidOn(['2026-11-29']), w).paidTodayIds).toStrictEqual([
        'purchase-2026-11-29',
      ]);
      expect(dueDates([weekly], paidOn(['2026-11-29']), w)).toStrictEqual([
        '2026-11-24',
        '2026-12-01',
        '2026-12-08',
      ]);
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

    it('still counts when it was missed before this payday, until paid or the following one was due', () => {
      // missed 20 Nov, payday 25 Nov, read 2 Dec: unpaid, so it counts, and so does 20 Dec
      expect(dueDates([lapsed({ lateSince: '2026-11-20' })])).toStrictEqual(['2026-11-20', '2026-12-20']);
      // paid on 26 Nov: it is spending, not a bill; the next is on its own date, 20 Dec, before payday
      expect(dueDates([lapsed({ lateSince: '2026-11-20' })], [purchase('2026-11-26')])).toStrictEqual([
        '2026-12-20',
      ]);
    });

    it('is not settled by a payment of another amount (a price change: a known limit, D-129)', () => {
      const repriced = purchase('2026-12-01', { amount: { minor: 149_900, currency: 'LKR' } });
      expect(dueDates([lapsed()], [repriced])).toStrictEqual(['2026-11-28']);
    });
  });

  describe('a series whose statement is late (detection sees a lapse, the payments say otherwise)', () => {
    it('counts a weekly series’ coming weeks when every missed date was paid by SMS', () => {
      // statements stop at 10 Nov; SMS payments on 17 Nov, 24 Nov and 1 Dec; read 3 Dec
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-17' });
      const paid = ['2026-11-17', '2026-11-24', '2026-12-01'].map((date) =>
        purchase(date, { amount: { minor: 50_000, currency: 'LKR' } }),
      );
      expect(dueDates([weekly], paid, window({ today: '2026-12-03' }))).toStrictEqual([
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });

    it('counts a monthly series’ next bill when the two months the statement missed were paid', () => {
      const monthly = lapsed({ lateSince: '2026-10-10' });
      expect(dueDates([monthly], [purchase('2026-10-10'), purchase('2026-11-10')])).toStrictEqual([
        '2026-12-10',
      ]);
    });

    it('keeps the schedule when a missed date was paid late: a late payment does not push the next date', () => {
      const monthly = lapsed({ lateSince: '2026-10-10' });
      expect(dueDates([monthly], [purchase('2026-10-11'), purchase('2026-11-11')])).toStrictEqual([
        '2026-12-10',
      ]);
    });

    it('counts the biller’s real next date after a late payment, never the payment’s date a month on', () => {
      // on the 10th each month; statements stop in September; SMS payments on 13 Oct and 10 Nov
      const monthly = lapsed({ lateSince: '2026-10-10' });
      const paid = [purchase('2026-10-13'), purchase('2026-11-10')];
      expect(dueDates([monthly], paid)).toStrictEqual(['2026-12-10']);
      // a month on, with 10 Dec paid: January's still counts
      const january = window({ today: '2027-01-02', nextPayday: '2027-01-25' });
      expect(dueDates([monthly], [...paid, purchase('2026-12-10')], january)).toStrictEqual(['2027-01-10']);
    });

    it('keeps a bill due before payday when the payments before it were late', () => {
      // paid 13 Oct and 13 Nov, three days late each time; payday 11 Dec: the 10 Dec bill is this cycle's
      const monthly = lapsed({ lateSince: '2026-10-10' });
      const w = window({ nextPayday: '2026-12-11' });
      expect(dueDates([monthly], [purchase('2026-10-13'), purchase('2026-11-13')], w)).toStrictEqual([
        '2026-12-10',
      ]);
    });

    it('keeps a weekly series paid two days late each week on its own dates', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-17' });
      const paid = ['2026-11-19', '2026-11-26', '2026-12-03'].map((date) =>
        purchase(date, { amount: { minor: 50_000, currency: 'LKR' } }),
      );
      expect(upcomingBills([weekly], paid, window({ today: '2026-12-03' }))).toStrictEqual({
        due: ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22'].map((dueOn) => ({
          seriesId: 'series-hosting',
          merchant: 'SAMPLE HOSTING',
          dueOn,
          amountMinor: 50_000,
        })),
        paidTodayIds: ['purchase-2026-12-03'],
      });
    });

    it('keeps the schedule when a missed date was paid early: an early payment does not pull the next date in', () => {
      // missed 26 Nov, paid early on 24 Nov (before the 25 Nov payday): the next is 26 Dec, after payday
      const monthly = lapsed({ lateSince: '2026-11-26' });
      expect(dueDates([monthly], [purchase('2026-11-24')])).toStrictEqual([]);
    });

    it('stops at the first date still unpaid: it counts that one and the coming ones, then stops', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-17' });
      const once = [purchase('2026-11-17', { amount: { minor: 50_000, currency: 'LKR' } })];
      // 24 Nov unpaid, and its following date (1 Dec) has passed: the series reads as stopped
      expect(dueDates([weekly], once, window({ today: '2026-12-03' }))).toStrictEqual([]);
      // on 30 Nov it was still counting the 24 Nov charge, beside the weeks to come
      expect(dueDates([weekly], once, window({ today: '2026-11-30' }))).toStrictEqual([
        '2026-11-24',
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });
  });

  describe('a skipped charge: a later date on its schedule is paid (D-129)', () => {
    // monthly on the 5th; the statement stops at 5 Oct; the biller skipped 5 Nov (a free month)
    const monthly = lapsed({ lateSince: '2026-11-05' });
    const january = window({ today: '2026-12-10', nextPayday: '2027-01-15' });

    it('goes on from the later payment as current: 5 Jan counts, and 5 Nov never does', () => {
      expect(dueDates([monthly], [purchase('2026-12-05')], january)).toStrictEqual(['2027-01-05']);
      // with payday on 25 Dec, 5 Jan is the next pay's: nothing counts
      expect(dueDates([monthly], [purchase('2026-12-05')], window({ today: '2026-12-10' }))).toStrictEqual(
        [],
      );
    });

    it('still reads as stopped when no later date is paid', () => {
      expect(dueDates([monthly], [], january)).toStrictEqual([]);
    });

    it('takes a late payment of the later date the same way', () => {
      // 5 Dec paid three days late, on 8 Dec
      expect(dueDates([monthly], [purchase('2026-12-08')], january)).toStrictEqual(['2027-01-05']);
      // before that payment, on 7 Dec, nothing later was paid: a second miss reads as stopped
      expect(
        dueDates([monthly], [], window({ today: '2026-12-07', nextPayday: '2027-01-15' })),
      ).toStrictEqual([]);
    });

    it('skips a weekly charge the same way, and counts the weeks after the one paid', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-17' });
      expect(dueDates([weekly], paidOn(['2026-11-24']), window({ today: '2026-11-26' }))).toStrictEqual([
        '2026-12-01',
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });

    it('does not read a payment just before the later date as a skip: it may be the missed one, late', () => {
      // paid on 4 Dec: 5 Dec paid a day early, or 5 Nov paid a month late; both count, the safe way
      const bills = upcomingBills(
        [monthly],
        [purchase('2026-12-04')],
        window({ today: '2026-12-04', nextPayday: '2027-01-15' }),
      );
      expect([bills.due.map((b) => b.dueOn), bills.paidTodayIds]).toStrictEqual([
        ['2026-11-05', '2026-12-05', '2027-01-05'],
        ['purchase-2026-12-04'],
      ]);
      // weekly, read on the later date itself: missed 24 Nov, paid 30 Nov, the day before 1 Dec.
      // Either way two bills are owed (24 Nov or 1 Dec, and 8 Dec), and two count.
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const onTheDate = window({ today: '2026-12-01', nextPayday: '2026-12-10' });
      expect(dueDates([weekly], paidOn(['2026-11-30']), onTheDate)).toStrictEqual([
        '2026-11-24',
        '2026-12-08',
      ]);
    });

    it('does not read the series as stopped once the later date, paid just before it, has passed', () => {
      // the same 4 Dec payment, read on 10 Dec: whichever date it paid, the series is alive, so 5 Jan
      // (before the 15 Jan payday) is owed and must count
      const later = window({ today: '2026-12-10', nextPayday: '2027-01-15' });
      expect(dueDates([monthly], [purchase('2026-12-04')], later)).toContain('2027-01-05');
      // weekly: missed 24 Nov, paid 30 Nov (a day before 1 Dec), read 2 Dec: 8 Dec is owed
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const nextDay = window({ today: '2026-12-02', nextPayday: '2026-12-10' });
      expect(dueDates([weekly], paidOn(['2026-11-30']), nextDay)).toContain('2026-12-08');
    });

    it('counts a series paid again after years when that payment came a day or two early', () => {
      // monthly on the 10th, lapsed in 2022, paid again on 8 Dec (2 days early), read 15 Dec: 10 Jan is owed
      const resumed = lapsed({ lateSince: '2022-01-10' });
      const w = window({ today: '2026-12-15', nextPayday: '2027-01-15' });
      expect(dueDates([resumed], [purchase('2026-12-08')], w)).toContain('2027-01-10');
    });

    it('takes a payment just before a later date that has passed as the missed one’s, paid late', () => {
      const paid = [purchase('2026-12-04')];
      const dec6 = window({ today: '2026-12-06', nextPayday: '2027-01-15' });
      const dec10 = window({ today: '2026-12-10', nextPayday: '2027-01-15' });
      const dec5 = window({ today: '2026-12-05', nextPayday: '2027-01-15' });
      // from 6 Dec: 5 Nov paid late (4 Dec), so 5 Dec is unpaid and counts, beside 5 Jan
      expect(dueDates([monthly], paid, dec6)).toStrictEqual(['2026-12-05', '2027-01-05']);
      expect(dueDates([monthly], paid, dec10)).toStrictEqual(['2026-12-05', '2027-01-05']);
      // on 5 Dec itself it still pays 5 Dec early, and 5 Nov counts: two bills either way
      expect(dueDates([monthly], paid, dec5)).toStrictEqual(['2026-11-05', '2027-01-05']);
    });

    it('counts the later date, unpaid, for a weekly series and one paid again after years', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const nextDay = window({ today: '2026-12-02', nextPayday: '2026-12-10' });
      expect(dueDates([weekly], paidOn(['2026-11-30']), nextDay)).toStrictEqual(['2026-12-01', '2026-12-08']);
      const resumed = lapsed({ lateSince: '2022-01-10' });
      const w = window({ today: '2026-12-15', nextPayday: '2027-01-15' });
      expect(dueDates([resumed], [purchase('2026-12-08')], w)).toStrictEqual(['2026-12-10', '2027-01-10']);
    });

    it('counts a series that missed two dates from its payment just before the next one, not only after it', () => {
      // monthly on the 10th, lapsed in 2022, paid again on 8 Dec (2 days early); payday 15 Jan. Whichever
      // date 8 Dec paid, the series is alive and 10 Jan is owed; from 11 Dec two bills count, so here too
      const resumed = lapsed({ lateSince: '2022-01-10' });
      for (const today of ['2026-12-09', '2026-12-10']) {
        const due = dueDates(
          [resumed],
          [purchase('2026-12-08')],
          window({ today, nextPayday: '2027-01-15' }),
        );
        expect(due).toContain('2027-01-10');
        expect(due).toHaveLength(2);
      }
      // weekly: missed 24 Nov and 1 Dec, paid 7 Dec (a day before 8 Dec), read 8 Dec: 15 Dec is owed
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const dec8 = window({ today: '2026-12-08', nextPayday: '2026-12-20' });
      expect(dueDates([weekly], paidOn(['2026-12-07']), dec8)).toContain('2026-12-15');
      expect(dueDates([weekly], paidOn(['2026-12-07']), dec8)).toHaveLength(2);
      // monthly: missed 5 Nov and 5 Dec, paid 3 Jan (2 days before 5 Jan), read 4 Jan: 5 Feb is owed
      const jan4 = window({ today: '2027-01-04', nextPayday: '2027-02-10' });
      expect(dueDates([monthly], [purchase('2027-01-03')], jan4)).toContain('2027-02-05');
    });

    it('counts the same two bills each day for a series paid again after years, from the payment on', () => {
      // monthly on the 10th, lapsed in 2022, paid on 8 Dec, two days before 10 Dec; payday 15 Jan
      const resumed = lapsed({ lateSince: '2022-01-10' });
      const paid = [purchase('2026-12-08')];
      const on = (today: string) =>
        dueDates([resumed], paid, window({ today, nextPayday: '2027-01-15' })).join(' ');
      // until 10 Dec passes it paid 10 Dec early and 10 Nov counts; from 11 Dec it was 10 Nov's, late
      expect([on('2026-12-09'), on('2026-12-10'), on('2026-12-11')]).toStrictEqual([
        '2026-11-10 2027-01-10',
        '2026-11-10 2027-01-10',
        '2026-12-10 2027-01-10',
      ]);
    });

    it('counts exactly what a weekly or monthly series that missed two dates owes, day by day', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const paid = paidOn(['2026-12-07']);
      const dec7 = window({ today: '2026-12-07', nextPayday: '2026-12-20' });
      const dec8 = window({ today: '2026-12-08', nextPayday: '2026-12-20' });
      const dec9 = window({ today: '2026-12-09', nextPayday: '2026-12-20' });
      // 7 Dec: 8 Dec paid today counts once, as the bill, beside 1 Dec and 15 Dec
      expect([
        dueDates([weekly], paid, dec7),
        upcomingBills([weekly], paid, dec7).paidTodayIds,
      ]).toStrictEqual([['2026-12-01', '2026-12-08', '2026-12-15'], ['purchase-2026-12-07']]);
      expect(dueDates([weekly], paid, dec8)).toStrictEqual(['2026-12-01', '2026-12-15']);
      expect(dueDates([weekly], paid, dec9)).toStrictEqual(['2026-12-08', '2026-12-15']);
      const jan4 = window({ today: '2027-01-04', nextPayday: '2027-02-10' });
      expect(dueDates([monthly], [purchase('2027-01-03')], jan4)).toStrictEqual(['2026-12-05', '2027-02-05']);
    });

    it('takes one of two payments just before a date as the missed one’s, late, before that date passes too', () => {
      // missed 24 Nov; on 30 Nov two payments, catching up: 24 Nov's, late, and 1 Dec's, early
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-24' });
      const amount = { minor: 50_000, currency: 'LKR' } as const;
      const both = [
        purchase('2026-11-30', { id: 'catch-up-0', amount }),
        purchase('2026-11-30', { id: 'catch-up-1', amount }),
      ];
      const nov30 = window({ today: '2026-11-30', nextPayday: '2026-12-10' });
      const dec1 = window({ today: '2026-12-01', nextPayday: '2026-12-10' });
      const dec2 = window({ today: '2026-12-02', nextPayday: '2026-12-10' });
      expect(upcomingBills([weekly], both, nov30)).toStrictEqual({
        due: ['2026-11-24', '2026-12-01', '2026-12-08'].map((dueOn) => ({
          seriesId: 'series-hosting',
          merchant: 'SAMPLE HOSTING',
          dueOn,
          amountMinor: 50_000,
        })),
        paidTodayIds: ['catch-up-0', 'catch-up-1'],
      });
      // from the next day both are spending, and only 8 Dec is owed: the same before and after 1 Dec
      expect([dueDates([weekly], both, dec1), dueDates([weekly], both, dec2)]).toStrictEqual([
        ['2026-12-08'],
        ['2026-12-08'],
      ]);
    });

    it('takes a skip older than the walk’s two periods as paid: payments since read as their own (D-129)', () => {
      // monthly on the 16th, paid a day or two early, July skipped; payday 3 Oct
      const early = lapsed({ lateSince: '2026-07-16' });
      const paid = [purchase('2026-08-14'), purchase('2026-09-15')];
      const sep16 = window({ today: '2026-09-16', nextPayday: '2026-10-03' });
      const sep17 = window({ today: '2026-09-17', nextPayday: '2026-10-03' });
      // on 16 Sep July is in the walk: 14 Aug may be July's, a month late, so 16 Aug counts
      expect(dueDates([early], paid, sep16)).toStrictEqual(['2026-08-16']);
      // on 17 Sep July is two periods back, taken as paid: 14 Aug and 15 Sep paid their own dates
      expect(dueDates([early], paid, sep17)).toStrictEqual([]);
    });

    it('skips it when the later date is paid today, and counts that one once, as the bill', () => {
      const weekly = lapsed({ ...WEEKLY, lateSince: '2026-11-26' });
      const bills = upcomingBills([weekly], paidOn(['2026-12-03']), window({ today: '2026-12-03' }));
      expect([bills.due.map((b) => b.dueOn), bills.paidTodayIds]).toStrictEqual([
        ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24'],
        ['purchase-2026-12-03'],
      ]);
    });
  });

  describe('a series that lapsed long ago (its statement stopped years back)', () => {
    const weekly = lapsed({ ...WEEKLY, lateSince: '2023-09-05' });

    it('still counts its coming weeks when every week since was paid (170 of them)', () => {
      expect(weeksFrom2023('2026-12-02')).toHaveLength(170);
      expect(dueDates([weekly], paidOn(weeksFrom2023('2026-12-02')))).toStrictEqual([
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });

    it('reads as stopped when nothing was paid lately, however long ago it lapsed', () => {
      expect(dueDates([weekly], [])).toStrictEqual([]);
      expect(dueDates([weekly], paidOn(weeksFrom2023('2024-01-01')))).toStrictEqual([]);
    });

    it('counts again once it is paid again: weeks before the last two are taken as paid (D-129)', () => {
      expect(dueDates([weekly], paidOn(['2026-11-24', '2026-12-01']))).toStrictEqual([
        '2026-12-08',
        '2026-12-15',
        '2026-12-22',
      ]);
    });
  });

  describe('billsReadFrom: the first purchase date the bills can need', () => {
    it('reads two of a lapsed series’ dates back at most, however long ago it lapsed', () => {
      // the walk starts at 24 Nov (its following date, 1 Dec, has passed), less a weekly day's tolerance
      expect(billsReadFrom([lapsed({ ...WEEKLY, lateSince: '2023-09-05' })], window())).toBe('2026-11-23');
    });

    it('reads from the date a recently lapsed series missed, less its tolerance', () => {
      expect(billsReadFrom([lapsed({ lateSince: '2026-10-10' })], window())).toBe('2026-10-08');
    });

    it('reads from a current series’ next date less its tolerance, and never later than today’s widest', () => {
      expect(billsReadFrom([charge({ nextExpected: '2026-11-30' })], window())).toBe('2026-11-28');
      expect(billsReadFrom([charge({ nextExpected: '2026-12-15' })], window())).toBe('2026-11-29');
      expect(billsReadFrom([], window())).toBe('2026-11-29');
    });

    it('leaves out a series in another currency', () => {
      const usd = lapsed({ lateSince: '2026-06-10', amount: { minor: 1000, currency: 'USD' } });
      expect(billsReadFrom([usd], window())).toBe('2026-11-29');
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

    it('leaves a seen transaction of another amount as spending (a second outflow line)', () => {
      const seen = charge({ nextExpected: '2027-01-02', lastPaidId: 'statement-today' });
      const today = purchase('2026-12-02', {
        id: 'statement-today',
        amount: { minor: 300_000, currency: 'LKR' },
      });
      expect(upcomingBills([seen], [today], window())).toStrictEqual({ due: [], paidTodayIds: [] });
    });

    it('leaves it alone when that payment was on an earlier day: it is spending already', () => {
      const seen = charge({ nextExpected: '2027-01-01', lastPaidId: 'statement-yesterday' });
      const yesterday = purchase('2026-12-01', { id: 'statement-yesterday' });
      expect(upcomingBills([seen], [yesterday], window())).toStrictEqual({ due: [], paidTodayIds: [] });
    });

    it('bills a payment two series both saw only once: the first takes it', () => {
      const first = charge({
        seriesId: 'series-a',
        nextExpected: '2027-01-02',
        lastPaidId: 'statement-today',
      });
      const second = charge({
        seriesId: 'series-b',
        nextExpected: '2027-01-02',
        lastPaidId: 'statement-today',
      });
      const today = purchase('2026-12-02', { id: 'statement-today' });
      expect(upcomingBills([first, second], [today], window())).toStrictEqual({
        due: [
          { seriesId: 'series-a', merchant: 'SAMPLE HOSTING', dueOn: '2026-12-02', amountMinor: 129_900 },
        ],
        paidTodayIds: ['statement-today'],
      });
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

  it('takes a payment made just before payday as the bill paid early: it was the last pay’s spending', () => {
    const w = window({ today: '2026-11-26' });
    expect(dueDates([charge({ nextExpected: '2026-11-26' })], [purchase('2026-11-24')], w)).toStrictEqual([]);
  });

  it('never takes the next charge’s early payment as a missed one’s', () => {
    // missed 28 Nov; a payment on 27 Dec belongs to the 28 Dec charge, not to it
    const w = window({ today: '2026-12-27', nextPayday: '2026-12-28' });
    // 28 Dec is the next pay's: the payment stays today's spending and 28 Nov counts, the larger reading
    expect(upcomingBills([lapsed()], [purchase('2026-12-27')], w)).toStrictEqual({
      due: [
        { seriesId: 'series-hosting', merchant: 'SAMPLE HOSTING', dueOn: '2026-11-28', amountMinor: 129_900 },
      ],
      paidTodayIds: [],
    });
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
