/**
 * Upcoming bills for Safe to spend (ARCHITECTURE.md §5.8, D-129): the confirmed recurring charges
 * still to pay before the next payday. Pure; integer minor units.
 *
 * - Only confirmed series count, and only while detection still sees them (a next estimate).
 * - Each estimate from today up to the day before the next payday is a bill. A charge due on
 *   payday itself is left to the new pay.
 * - A late bill (its estimate has passed, no payment yet) still counts until it is paid or its next
 *   estimate arrives, and never from before the cycle started: only the latest passed estimate of
 *   a series, so it never counts twice with the next occurrence.
 * - A purchase this cycle with the same merchant and amount, from the cadence's tolerance before an
 *   estimate up to today, is that bill's payment; each purchase pays one bill. Paid before today, it
 *   is in spending already, so the bill no longer counts. Paid today, the bill still counts today
 *   and the payment is reported (paidTodayMinor) for Safe to spend to take out of today's spending:
 *   either way the bill is counted once, and tomorrow it is simply spending.
 */
import { add } from '../money.ts';
import { normalizeMerchant } from '../parsers/merchant.ts';
import { cadenceToleranceDays, followingDate } from '../recurring.ts';
import type { ChargeCadence } from '../recurring.ts';
import type { Currency, Minor, Money } from '../types.ts';
import { daysBetween } from './dates.ts';

/** A weekly series from the oldest plausible estimate never needs more steps than this. */
const MAX_STEPS = 120;

export interface ConfirmedCharge {
  seriesId: string;
  /** The series' merchant key. */
  merchant: string;
  amount: Money;
  cadence: ChargeCadence;
  /** Detection's next estimate; null once detection no longer sees the series. */
  nextExpected: string | null;
}

/** A purchase this cycle that may be a bill paid (any source: SMS, statement, by hand). */
export interface CyclePurchase {
  merchant: string | null;
  /** What left the account: positive. */
  amount: Money;
  date: string;
}

export interface BillWindow {
  today: string;
  /** The first day of the next cycle: bills due on it are not this cycle's. */
  nextPayday: string;
  cycleStart: string;
  currency: Currency;
}

export interface UpcomingBill {
  seriesId: string;
  merchant: string;
  dueOn: string;
  amountMinor: Minor;
}

export interface UpcomingBills {
  /** Bills still to pay before the next payday, those paid today included. */
  due: UpcomingBill[];
  /** Today's purchases that paid one of `due`: they are in today's spending too. */
  paidTodayMinor: Minor;
}

/**
 * The estimates of one series that count: the latest passed one while the next has not come and
 * it is within the cycle, then each one from today up to (not including) the next payday.
 */
function dueDates(charge: ConfirmedCharge, w: BillWindow): string[] {
  const dates: string[] = [];
  let late: string | null = null;
  let date = charge.nextExpected;
  for (let step = 0; date !== null && date < w.nextPayday && step < MAX_STEPS; step += 1) {
    if (date < w.today) late = date;
    else dates.push(date);
    date = followingDate(date, charge.cadence);
  }
  const stillLate = late !== null && late >= w.cycleStart && followingDate(late, charge.cadence) > w.today;
  return stillLate && late !== null ? [late, ...dates] : dates;
}

interface Payment {
  key: string;
  minor: Minor;
  date: string;
}

function paymentsThisCycle(purchases: readonly CyclePurchase[], w: BillWindow): Payment[] {
  return purchases.flatMap((p) =>
    p.merchant !== null && p.amount.currency === w.currency && p.date >= w.cycleStart && p.date <= w.today
      ? [{ key: normalizeMerchant(p.merchant), minor: p.amount.minor, date: p.date }]
      : [],
  );
}

export function upcomingBills(
  charges: readonly ConfirmedCharge[],
  purchases: readonly CyclePurchase[],
  w: BillWindow,
): UpcomingBills {
  const payments = paymentsThisCycle(purchases, w);
  const used = new Set<number>();
  const due: UpcomingBill[] = [];
  let paidTodayMinor = 0;
  for (const charge of charges) {
    if (charge.amount.currency !== w.currency) continue;
    const key = normalizeMerchant(charge.merchant);
    const tolerance = cadenceToleranceDays(charge.cadence);
    for (const dueOn of dueDates(charge, w)) {
      const paid = payments.findIndex(
        (p, i) =>
          !used.has(i) &&
          p.key === key &&
          p.minor === charge.amount.minor &&
          daysBetween(p.date, dueOn) <= tolerance,
      );
      const payment = paid === -1 ? undefined : payments[paid];
      const bill = {
        seriesId: charge.seriesId,
        merchant: charge.merchant,
        dueOn,
        amountMinor: charge.amount.minor,
      };
      if (payment === undefined) {
        due.push(bill);
        continue;
      }
      used.add(paid);
      if (payment.date === w.today) {
        due.push(bill);
        paidTodayMinor = add(paidTodayMinor, payment.minor);
      }
    }
  }
  return {
    due: due.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.merchant.localeCompare(b.merchant)),
    paidTodayMinor,
  };
}

export function billsTotal(bills: readonly UpcomingBill[]): Minor {
  return add(...bills.map((b) => b.amountMinor));
}
