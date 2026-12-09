/**
 * Upcoming bills for Safe to spend (ARCHITECTURE.md §5.8, D-129): the confirmed recurring charges
 * still to pay before the next payday. Pure; integer minor units.
 *
 * - Only confirmed series count; an unconfirmed pattern never does.
 * - A current series (detection expects its next charge): each estimate from today up to the day
 *   before the next payday is a bill. A charge due on payday itself is left to the new pay. Its
 *   latest passed estimate counts too while unpaid and the next has not come (detection allows 1 to
 *   3 days), even when it fell before this payday: it was never paid from the last pay.
 * - A lapsed series (no statement shows its next charge past that tolerance) is walked along its
 *   own schedule from the estimate it missed:
 *   - At most two of its periods back: from the latest estimate whose following charge was due
 *     before today, as an older one can no longer count. Older ones are taken as paid; the walk
 *     still sees a stopped series stop. So a skip older than that is taken as a skip, and a
 *     payment just before the date after it reads as that date's own.
 *   - Each estimate paid (from any source: SMS, by hand, a feed), early or late, steps on to the
 *     next estimate, never to a date a period after the payment: a late payment moving the dates
 *     could count a bill already paid and miss the real next one. If every one is paid up to
 *     today, the series is current again and its coming estimates count as usual (a late
 *     statement is not a missed payment).
 *   - An unpaid one does not stop a series its payments show alive (each reading here errs toward
 *     counting a bill, except catching up, below: D-129, engineering call 4; the walk's two-period
 *     limit above is the other exception, call 2). It is skipped, neither a bill nor a stop, when a
 *     later estimate was paid on or after its date (a biller's free month), or when the estimate
 *     after the following one was paid early (two dates missed, then paid again just before the
 *     next). It is paid late by a payment a day or two before the following date once that date has
 *     passed (until then the payment pays that date early, and the missed one still counts), or
 *     when two such payments sit just before it (catching up: one is the missed one's).
 *   - Otherwise the first one still unpaid counts, and so do the coming ones before payday, until
 *     a payment for it posts, or until the date the following charge was due has passed with still
 *     no payment: then the series reads as stopped and nothing counts, so a cancelled
 *     subscription does not count forever.
 * - An estimate's payment is a purchase with the same merchant and amount, from the cadence's
 *   tolerance before it, or any day after it (a payment just before payday included: it was the
 *   last pay's spending), and before the following charge's own window; each purchase pays one bill. A
 *   repriced payment does not match: a known limit (D-129), bounded by the following estimate.
 * - Paid before today, a bill is in spending already and no longer counts. Paid today it still
 *   counts today, and its payment is reported (paidTodayIds) so Safe to spend takes it out of
 *   today's spending: a bill counts once, and tomorrow it is simply spending. That holds when the
 *   payment is already detection's evidence too (a statement covering today imported today).
 * - The purchases read for this start at billsReadFrom: the oldest estimate a series still settles,
 *   less its tolerance, so a series cancelled years ago costs no more to read than a current one.
 */
import { normalizeMerchant } from '../parsers/merchant.ts';
import { cadenceToleranceDays, followingDate, WIDEST_TOLERANCE_DAYS } from '../recurring.ts';
import type { ChargeCadence } from '../recurring.ts';
import { add } from '../money.ts';
import type { Currency, Minor, Money } from '../types.ts';
import { addDays } from './dates.ts';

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

/** The payments no bill has taken yet with the series' merchant and amount, dated in [from, to). */
function unusedPayments(walk: Walk, from: string, to: string): number[] {
  return walk.payments.flatMap((p, i) =>
    !walk.used.has(i) &&
    p.key === walk.key &&
    p.minor === walk.charge.amount.minor &&
    p.date >= from &&
    p.date < to
      ? [i]
      : [],
  );
}

/**
 * Where the estimate's payment is among the payments no bill has taken yet (-1 if none posted): a
 * purchase of the series' merchant and amount on or after `from`, and before the following charge's
 * own window.
 */
function findPayment(walk: Walk, dueOn: string, from: string): number {
  const nextWindow = addDays(followingDate(dueOn, walk.charge.cadence), -walk.tolerance);
  return unusedPayments(walk, from, nextWindow)[0] ?? -1;
}

/** Takes the payment at `found` (-1: none), so it pays no other bill. */
function take(walk: Walk, found: number): Payment | null {
  const payment = walk.payments[found];
  if (payment === undefined) return null;
  walk.used.add(found);
  return payment;
}

/** The estimate's payment, if one posted (up to its tolerance early): taken, so it pays no other bill. */
function paymentFor(walk: Walk, dueOn: string): Payment | null {
  return take(walk, findPayment(walk, dueOn, addDays(dueOn, -walk.tolerance)));
}

/**
 * A payment a day or two before `following` (within its tolerance), taken as the missed date's,
 * paid late (D-129):
 * - when `following` has passed: it paid the missed date late or `following` early, and either way
 *   the series is alive; this reading leaves `following` to count, the reading that counts a bill;
 * - when a second one is left for `following` itself: two payments just before it (catching up),
 *   one of them the missed date's.
 */
function paidJustBefore(walk: Walk, following: string): Payment | null {
  const early = unusedPayments(walk, addDays(following, -walk.tolerance), following);
  const needed = following < walk.w.today ? 1 : 2;
  return early.length >= needed ? take(walk, early[0] ?? -1) : null;
}

/** A date's payment posted today: the bill still counts today, once, and the payment leaves today's spending. */
function paidToday(walk: Walk, dueOn: string, payment: Payment): void {
  if (payment.date !== walk.w.today) return;
  bill(walk, dueOn);
  walk.paidTodayIds.push(payment.id);
}

/** Whether a payment for `dueOn` posted, from its tolerance before it on (nothing is taken). */
function paidEarly(walk: Walk, dueOn: string): boolean {
  return findPayment(walk, dueOn, addDays(dueOn, -walk.tolerance)) !== -1;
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

/**
 * Detection already saw today's payment (its evidence): the bill is due and paid today. A payment
 * another series took first (two series detection gave the same payment) is not billed again.
 */
function seenToday(walk: Walk): void {
  const { lastPaidId, amount } = walk.charge;
  const found = walk.payments.findIndex(
    (p) => p.id === lastPaidId && p.date === walk.w.today && p.minor === amount.minor,
  );
  if (lastPaidId === null || found === -1 || walk.used.has(found)) return;
  walk.used.add(found);
  bill(walk, walk.w.today);
  walk.paidTodayIds.push(lastPaidId);
}

/** A current series from its next estimate: the latest passed one while unpaid, then the coming ones. */
function current(walk: Walk, next: string): void {
  const { cadence } = walk.charge;
  const coming: string[] = [];
  let late: string | null = null;
  for (let date = next; date < walk.w.nextPayday; date = followingDate(date, cadence)) {
    if (date < walk.w.today) late = date;
    else coming.push(date);
  }
  if (late !== null && followingDate(late, cadence) > walk.w.today) settle(walk, late);
  for (const dueOn of coming) settle(walk, dueOn);
}

/**
 * Where a lapsed series' walk starts: the estimate it missed, or, when that is older, the latest
 * estimate on its schedule whose following charge was due before today. Nothing before it can
 * count, and an unpaid one there still reads the series as stopped.
 */
function walkFrom(missed: string, cadence: ChargeCadence, today: string): string {
  let date = missed;
  for (let next = followingDate(date, cadence); followingDate(next, cadence) < today;) {
    date = next;
    next = followingDate(next, cadence);
  }
  return date;
}

/**
 * Whether a later estimate on the schedule was paid on or after its date, up to today: then the
 * missed one was skipped (a free month, say), not a sign the series stopped. A payment before the
 * later date does not show it: it may be the missed one, paid late. Nothing is taken here.
 */
function paidLater(walk: Walk, missed: string): boolean {
  const { cadence } = walk.charge;
  for (let date = followingDate(missed, cadence); date <= walk.w.today; date = followingDate(date, cadence)) {
    if (findPayment(walk, date, date) !== -1) return true;
  }
  return false;
}

/** A lapsed series walked along its schedule (see the note at the top of this file). */
function lapsed(walk: Walk, missed: string): void {
  const { cadence } = walk.charge;
  for (let date = walkFrom(missed, cadence, walk.w.today); ; date = followingDate(date, cadence)) {
    if (date >= walk.w.today) {
      current(walk, date);
      return;
    }
    const payment = paymentFor(walk, date);
    if (payment === null) {
      // Skipped when a later date is paid: neither a bill nor a stop, the walk goes on to that date.
      if (paidLater(walk, date)) continue;
      const following = followingDate(date, cadence);
      // Paid just before the following date: this one's, late (paidJustBefore); the walk goes on.
      const late = paidJustBefore(walk, following);
      if (late !== null) {
        paidToday(walk, date, late);
        continue;
      }
      // The date after that already paid: two dates missed, then paid again just before the next.
      // The series is alive: this one reads as skipped, and the walk goes on (that date settles it).
      if (following < walk.w.today && paidEarly(walk, followingDate(following, cadence))) continue;
      // Unpaid: it counts, and so do the coming ones before payday, until the following charge was
      // due; then the series reads as stopped and none of it counts.
      if (following >= walk.w.today) {
        bill(walk, date);
        current(walk, following);
      }
      return;
    }
    paidToday(walk, date, payment);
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

/**
 * The first purchase date upcomingBills can need for these charges: the oldest estimate a series
 * settles (a lapsed one's walk start, a current one's next estimate) less its cadence's tolerance,
 * and at least the widest tolerance before today, for a bill paid early.
 */
export function billsReadFrom(
  charges: readonly ConfirmedCharge[],
  w: Pick<BillWindow, 'today' | 'currency'>,
): string {
  const starts = charges.flatMap((c) => {
    if (c.amount.currency !== w.currency) return [];
    const first = c.lateSince === null ? c.nextExpected : walkFrom(c.lateSince, c.cadence, w.today);
    return first === null ? [] : [addDays(first, -cadenceToleranceDays(c.cadence))];
  });
  let from = addDays(w.today, -WIDEST_TOLERANCE_DAYS);
  for (const start of starts) if (start < from) from = start;
  return from;
}

export function billsTotal(bills: readonly UpcomingBill[]): Minor {
  return add(...bills.map((b) => b.amountMinor));
}
