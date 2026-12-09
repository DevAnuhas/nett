/**
 * Upcoming bills for Safe to spend (ARCHITECTURE.md §5.8, D-129): the confirmed recurring charges
 * still to pay before the next payday. Pure; integer minor units.
 *
 * - Only confirmed series count; an unconfirmed pattern never does.
 * - A current series (detection expects its next charge): each estimate from today up to the day
 *   before the next payday is a bill. A charge due on payday itself is left to the new pay. Its
 *   latest passed estimate counts too while unpaid and the next has not come (detection allows 1 to
 *   3 days), even when it fell before this payday: it was never paid from the last pay.
 * - A lapsed series (no statement shows its next charge past that tolerance) is walked from the
 *   estimate it missed: each one paid (from any source: SMS, by hand, a feed) steps on from its
 *   payment when that was late, from its own date when early. If every one is paid up to today, the
 *   series is current again and its coming estimates
 *   count as usual (a late statement is not a missed payment). The first one still unpaid counts,
 *   never the ones after it, until a payment for it posts, or until the date the following charge
 *   was due has passed with still no payment: then the series reads as stopped and nothing counts,
 *   so a cancelled subscription does not count forever.
 * - An estimate's payment is a purchase with the same merchant and amount, from the cadence's
 *   tolerance before it up to today (a payment just before payday included: it was the last pay's
 *   spending), and before the following charge's own window; each purchase pays one bill. A
 *   repriced payment does not match: a known limit (D-129), bounded by the following estimate.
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
import { addDays, daysBetween } from './dates.ts';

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

interface Payment {
  id: string;
  key: string;
  minor: Minor;
  date: string;
}

/** Purchases that may be bills paid, up to today, in the bills' currency. */
function paymentsUpTo(purchases: readonly CyclePurchase[], w: BillWindow): Payment[] {
  return purchases.flatMap((p) =>
    p.merchant !== null && p.amount.currency === w.currency && p.date <= w.today
      ? [{ id: p.id, key: normalizeMerchant(p.merchant), minor: p.amount.minor, date: p.date }]
      : [],
  );
}

/** One series being settled against the payments not yet taken by another bill. */
interface Walk {
  charge: ConfirmedCharge;
  key: string;
  tolerance: number;
  payments: readonly Payment[];
  used: Set<number>;
  w: BillWindow;
  due: UpcomingBill[];
  paidTodayIds: string[];
}

function bill(walk: Walk, dueOn: string): void {
  const { seriesId, merchant, amount } = walk.charge;
  walk.due.push({ seriesId, merchant, dueOn, amountMinor: amount.minor });
}

/** The estimate's payment, if one posted: taken, so it pays no other bill. */
function paymentFor(walk: Walk, dueOn: string): Payment | null {
  const nextWindow = addDays(followingDate(dueOn, walk.charge.cadence), -walk.tolerance);
  const found = walk.payments.findIndex(
    (p, i) =>
      !walk.used.has(i) &&
      p.key === walk.key &&
      p.minor === walk.charge.amount.minor &&
      daysBetween(p.date, dueOn) <= walk.tolerance &&
      p.date < nextWindow,
  );
  const payment = found === -1 ? undefined : walk.payments[found];
  if (payment === undefined) return null;
  walk.used.add(found);
  return payment;
}

/** A bill still counts when unpaid or paid today (then once, as the bill); paid before, it is spending. */
function settle(walk: Walk, dueOn: string): void {
  const payment = paymentFor(walk, dueOn);
  if (payment === null) {
    bill(walk, dueOn);
    return;
  }
  if (payment.date === walk.w.today) {
    bill(walk, dueOn);
    walk.paidTodayIds.push(payment.id);
  }
}

/** Detection already saw today's payment (its evidence): the bill is due and paid today. */
function seenToday(walk: Walk): void {
  const { lastPaidId, amount } = walk.charge;
  const found = walk.payments.findIndex(
    (p) => p.id === lastPaidId && p.date === walk.w.today && p.minor === amount.minor,
  );
  if (lastPaidId === null || found === -1) return;
  walk.used.add(found);
  bill(walk, walk.w.today);
  walk.paidTodayIds.push(lastPaidId);
}

/** A current series from its next estimate: the latest passed one while unpaid, then the coming ones. */
function current(walk: Walk, next: string): void {
  const { cadence } = walk.charge;
  const coming: string[] = [];
  let late: string | null = null;
  let date = next;
  for (let step = 0; date < walk.w.nextPayday && step < MAX_STEPS; step += 1) {
    if (date < walk.w.today) late = date;
    else coming.push(date);
    date = followingDate(date, cadence);
  }
  if (late !== null && followingDate(late, cadence) > walk.w.today) settle(walk, late);
  for (const dueOn of coming) settle(walk, dueOn);
}

/** A lapsed series walked from the estimate it missed (see the note at the top of this file). */
function lapsed(walk: Walk, missed: string): void {
  const { cadence } = walk.charge;
  let date = missed;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (date >= walk.w.today) {
      current(walk, date);
      return;
    }
    const payment = paymentFor(walk, date);
    if (payment === null) {
      // Unpaid: it counts until the following charge was due; then the series reads as stopped.
      if (followingDate(date, cadence) >= walk.w.today) bill(walk, date);
      return;
    }
    if (payment.date === walk.w.today) {
      bill(walk, date);
      walk.paidTodayIds.push(payment.id);
    }
    // Step on from the payment when it was late (it moves the schedule), from the date when early.
    date = followingDate(payment.date > date ? payment.date : date, cadence);
  }
}

export function upcomingBills(
  charges: readonly ConfirmedCharge[],
  purchases: readonly CyclePurchase[],
  w: BillWindow,
): UpcomingBills {
  const payments = paymentsUpTo(purchases, w);
  const used = new Set<number>();
  const due: UpcomingBill[] = [];
  const paidTodayIds: string[] = [];
  for (const charge of charges) {
    if (charge.amount.currency !== w.currency) continue;
    const key = normalizeMerchant(charge.merchant);
    const tolerance = cadenceToleranceDays(charge.cadence);
    const walk: Walk = { charge, key, tolerance, payments, used, w, due, paidTodayIds };
    seenToday(walk);
    if (charge.lateSince !== null) lapsed(walk, charge.lateSince);
    else if (charge.nextExpected !== null) current(walk, charge.nextExpected);
  }
  return {
    due: due.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.merchant.localeCompare(b.merchant)),
    paidTodayIds,
  };
}

export function billsTotal(bills: readonly UpcomingBill[]): Minor {
  return add(...bills.map((b) => b.amountMinor));
}
