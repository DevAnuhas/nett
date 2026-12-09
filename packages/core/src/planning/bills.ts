/**
 * Upcoming bills for Safe to spend (ARCHITECTURE.md §5.8, D-129): the confirmed recurring charges
 * still to pay before the next payday. Pure; integer minor units.
 *
 * - Only confirmed series count; an unconfirmed pattern never does.
 * - A current series (detection expects its next charge): each estimate from today up to the day
 *   before the next payday is a bill. A charge due on payday itself is left to the new pay. Its
 *   latest passed estimate, while detection still allows it (1 to 3 days late) and the next has not
 *   come, counts too, never from before the cycle started.
 * - A lapsed series (it missed a charge past that tolerance): only the missed charge counts, never
 *   its later ones, until a payment for it posts, or until the date the following charge was due
 *   has passed with still no payment. Then the series reads as stopped and nothing counts, so a
 *   cancelled subscription does not count forever. Never from before the cycle started either.
 * - A purchase this cycle with the same merchant and amount, from the cadence's tolerance before
 *   an estimate up to today, is that bill's payment; each purchase pays one bill. A repriced
 *   payment does not match: a known limit (D-129), bounded by the following estimate.
 * - Paid before today, a bill is in spending already and no longer counts. Paid today it still
 *   counts today, and its payment is reported (paidTodayIds) so Safe to spend takes it out of
 *   today's spending: a bill counts once, and tomorrow it is simply spending. That holds when the
 *   payment is already detection's evidence too (a statement covering today imported today).
 */
import { normalizeMerchant } from '../parsers/merchant.ts';
import { cadenceToleranceDays, followingDate } from '../recurring.ts';
import type { ChargeCadence } from '../recurring.ts';
import { add } from '../money.ts';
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
  /** Detection's next estimate while the series is current; null when it lapsed or is unseen. */
  nextExpected: string | null;
  /** The estimate a lapsed series missed; null while it is current or unseen. */
  lateSince: string | null;
  /** The transaction detection last saw this charge in, if any. */
  lastPaidId: string | null;
}

/** A purchase this cycle that may be a bill paid (any source: SMS, statement, by hand). */
export interface CyclePurchase {
  /** The transaction's id. */
  id: string;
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
  /** Today's purchases that paid one of `due`: Safe to spend takes them out of today's spending. */
  paidTodayIds: string[];
}

/**
 * A current series' estimates that count: the latest passed one while the next has not come and
 * it is within the cycle, then each one from today up to (not including) the next payday.
 */
function currentDueDates(next: string, cadence: ChargeCadence, w: BillWindow): string[] {
  const dates: string[] = [];
  let late: string | null = null;
  let date = next;
  for (let step = 0; date < w.nextPayday && step < MAX_STEPS; step += 1) {
    if (date < w.today) late = date;
    else dates.push(date);
    date = followingDate(date, cadence);
  }
  const stillLate = late !== null && late >= w.cycleStart && followingDate(late, cadence) > w.today;
  return stillLate && late !== null ? [late, ...dates] : dates;
}

/** A lapsed series' missed charge, while it can still be this cycle's bill; else nothing. */
function lapsedDueDates(missed: string, cadence: ChargeCadence, w: BillWindow): string[] {
  const stopped = followingDate(missed, cadence) < w.today;
  return missed >= w.cycleStart && !stopped ? [missed] : [];
}

function dueDates(charge: ConfirmedCharge, w: BillWindow): string[] {
  if (charge.lateSince !== null) return lapsedDueDates(charge.lateSince, charge.cadence, w);
  if (charge.nextExpected !== null) return currentDueDates(charge.nextExpected, charge.cadence, w);
  return [];
}

interface Payment {
  id: string;
  key: string;
  minor: Minor;
  date: string;
}

function paymentsThisCycle(purchases: readonly CyclePurchase[], w: BillWindow): Payment[] {
  return purchases.flatMap((p) =>
    p.merchant !== null && p.amount.currency === w.currency && p.date >= w.cycleStart && p.date <= w.today
      ? [{ id: p.id, key: normalizeMerchant(p.merchant), minor: p.amount.minor, date: p.date }]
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
  const paidTodayIds: string[] = [];
  const bill = (charge: ConfirmedCharge, dueOn: string): UpcomingBill => ({
    seriesId: charge.seriesId,
    merchant: charge.merchant,
    dueOn,
    amountMinor: charge.amount.minor,
  });
  for (const charge of charges) {
    if (charge.amount.currency !== w.currency) continue;
    // Detection already saw today's payment (its evidence): the bill is due and paid today.
    const { lastPaidId } = charge;
    const seenToday = payments.findIndex((p) => p.id === lastPaidId && p.date === w.today);
    if (lastPaidId !== null && seenToday !== -1) {
      used.add(seenToday);
      due.push(bill(charge, w.today));
      paidTodayIds.push(lastPaidId);
    }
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
      if (payment === undefined) {
        due.push(bill(charge, dueOn));
        continue;
      }
      used.add(paid);
      if (payment.date === w.today) {
        due.push(bill(charge, dueOn));
        paidTodayIds.push(payment.id);
      }
    }
  }
  return {
    due: due.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.merchant.localeCompare(b.merchant)),
    paidTodayIds,
  };
}

export function billsTotal(bills: readonly UpcomingBill[]): Minor {
  return add(...bills.map((b) => b.amountMinor));
}
