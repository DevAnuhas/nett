/**
 * Upcoming bills for Safe to spend (ARCHITECTURE.md §5.8, D-129): the confirmed recurring charges
 * still to pay between today and the next payday. Pure; integer minor units.
 *
 * - Only confirmed series count, and only while detection still sees them (a next estimate).
 * - Each estimate from today up to the day before the next payday is a bill. A charge due on
 *   payday itself is left to the new pay; an estimate already past is either late or already in
 *   spending, so it is left out (nothing is counted twice).
 * - A purchase this cycle with the same merchant and amount, at most the cadence's tolerance
 *   before an estimate, is that bill paid early: it is in spending already, so the bill is not
 *   counted. Each purchase pays one bill.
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

/** The estimates of one series from today up to (not including) the next payday. */
function dueDates(charge: ConfirmedCharge, w: BillWindow): string[] {
  const dates: string[] = [];
  let date = charge.nextExpected;
  for (let step = 0; date !== null && date < w.nextPayday && step < MAX_STEPS; step += 1) {
    if (date >= w.today) dates.push(date);
    date = followingDate(date, charge.cadence);
  }
  return dates;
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
): UpcomingBill[] {
  const payments = paymentsThisCycle(purchases, w);
  const used = new Set<number>();
  const bills: UpcomingBill[] = [];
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
      if (paid === -1) {
        bills.push({
          seriesId: charge.seriesId,
          merchant: charge.merchant,
          dueOn,
          amountMinor: charge.amount.minor,
        });
      } else {
        used.add(paid);
      }
    }
  }
  return bills.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.merchant.localeCompare(b.merchant));
}

export function billsTotal(bills: readonly UpcomingBill[]): Minor {
  return add(...bills.map((b) => b.amountMinor));
}
