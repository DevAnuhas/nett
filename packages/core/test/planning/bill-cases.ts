/**
 * Generated bill cases and the properties upcomingBills must hold for every one of them (D-129),
 * used by bills.property.test.ts. A case is one confirmed series: a schedule, the statement's last
 * charge (so the series is current or lapsed, as detection would see it), and a payment for each
 * later date that is missing, on time, early within its tolerance, or late (into the next date's
 * window too), read on a random day with a random payday. Each case comes from its seed alone, so a
 * failure names the seed that replays it. Synthetic data only.
 */
import { addDays, daysBetween } from '../../src/planning/dates.ts';
import { upcomingBills } from '../../src/planning/index.ts';
import type { ConfirmedCharge, CyclePurchase, UpcomingBills } from '../../src/planning/index.ts';
import { cadenceToleranceDays, followingDate } from '../../src/recurring.ts';
import type { ChargeCadence } from '../../src/recurring.ts';

const CADENCES: readonly ChargeCadence[] = ['weekly', 'monthly', 'quarterly', 'yearly'];
const PERIOD_DAYS: Record<ChargeCadence, number> = { weekly: 7, monthly: 30, quarterly: 91, yearly: 365 };
const AMOUNT = { minor: 129_900, currency: 'LKR' } as const;
const MODULUS = 2_147_483_647;
/** How many consecutive read days a lapsed case is followed for. */
const DAYS_FOLLOWED = 12;

export interface BillCase {
  seed: number;
  cadence: ChargeCadence;
  /** Every date on the series' schedule the case covers, in order. */
  schedule: string[];
  charge: ConfirmedCharge;
  /** Every payment, some after the read day (upcomingBills sees only those up to it). */
  payments: CyclePurchase[];
  today: string;
  nextPayday: string;
}

/** Draws thrown away first: consecutive seeds' first draws are nearly equal, so they would all pick one cadence. */
const WARM_UP_DRAWS = 8;

/** Park and Miller's minimal standard generator: seeded, so a case replays from its seed alone. */
function generator(seed: number): () => number {
  let state = (Math.abs(seed) % (MODULUS - 1)) + 1;
  const step = (): number => {
    state = (state * 48_271) % MODULUS;
    return state / MODULUS;
  };
  for (let draw = 0; draw < WARM_UP_DRAWS; draw += 1) step();
  return step;
}

function between(random: () => number, low: number, high: number): number {
  return low + Math.floor(random() * (high - low + 1));
}

function scheduleOf(from: string, until: string, cadence: ChargeCadence): string[] {
  const dates: string[] = [];
  for (let date = from; date <= until; date = followingDate(date, cadence)) dates.push(date);
  return dates;
}

/** One date's payment: none, on its date, early within its tolerance, or late (up to the next date). */
function paymentDate(random: () => number, due: string, cadence: ChargeCadence): string | null {
  const roll = random();
  if (roll < 0.35) return null;
  if (roll < 0.6) return due;
  if (roll < 0.8) return addDays(due, -between(random, 1, cadenceToleranceDays(cadence)));
  return addDays(due, between(random, 1, daysBetween(due, followingDate(due, cadence)) - 1));
}

/** Up to the statement's last charge, each date was paid on its date; through a gap, none was. */
function dateFor(
  random: () => number,
  due: string,
  c: { cadence: ChargeCadence; last: string; gapUntil: string },
): string | null {
  if (due <= c.last) return due;
  if (due <= c.gapUntil) return null;
  return paymentDate(random, due, c.cadence);
}

export function billCase(seed: number): BillCase {
  const random = generator(seed);
  const cadence = CADENCES[between(random, 0, CADENCES.length - 1)] ?? 'monthly';
  const period = PERIOD_DAYS[cadence];
  const today = addDays('2026-06-01', between(random, 0, 400));
  const schedule = scheduleOf(
    addDays(today, -between(random, 2 * period, 8 * period)),
    addDays(today, 3 * period),
    cadence,
  );
  const past = schedule.filter((d) => d < today);
  // The statement's last charge; everything up to it was paid on its date.
  const last = past[between(random, 0, past.length - 1)] ?? schedule[0] ?? today;
  // Sometimes nothing is paid for a stretch after it (a long lapse, or a cancelled series).
  const gapUntil = random() < 0.3 ? (schedule[between(random, 0, schedule.length - 1)] ?? last) : last;
  const payments = schedule
    .flatMap((due, i) => {
      const date = dateFor(random, due, { cadence, last, gapUntil });
      return date === null ? [] : [{ id: `p${i}`, merchant: 'SAMPLE HOSTING', amount: AMOUNT, date }];
    })
    .toSorted((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const expected = followingDate(last, cadence);
  const lapsed = daysBetween(expected, today) > cadenceToleranceDays(cadence);
  const charge: ConfirmedCharge = {
    seriesId: 'series',
    merchant: 'SAMPLE HOSTING',
    amount: AMOUNT,
    cadence,
    nextExpected: lapsed ? null : expected,
    lateSince: lapsed ? expected : null,
    lastPaidId: null,
  };
  return {
    seed,
    cadence,
    schedule,
    charge,
    payments,
    today,
    nextPayday: addDays(today, between(random, 1, 45)),
  };
}

/**
 * One case read the way the properties need it, each reading worked out once: a day's bills (the
 * walk needs a day's bills for that day's own checks and on both sides of each step), whether the
 * series is alive on a day, and each date's own window. Pure readings of a fixed case, so caching
 * changes no answer, only how often upcomingBills runs.
 */
class Reading {
  private readonly bills = new Map<string, UpcomingBills>();
  private readonly alives = new Map<string, boolean>();
  private readonly windows = new Map<string, { from: string; end: string }>();

  readonly c: BillCase;

  constructor(c: BillCase) {
    this.c = c;
  }

  billsOn(day: string): UpcomingBills {
    const known = this.bills.get(day);
    if (known !== undefined) return known;
    const bills = upcomingBills([this.c.charge], this.c.payments, {
      today: day,
      nextPayday: this.c.nextPayday,
      currency: 'LKR',
    });
    this.bills.set(day, bills);
    return bills;
  }

  /** A date's own window: from its early tolerance to the following date's tolerance before it. */
  private window(due: string): { from: string; end: string } {
    const known = this.windows.get(due);
    if (known !== undefined) return known;
    const tolerance = cadenceToleranceDays(this.c.cadence);
    const window = {
      from: addDays(due, -tolerance),
      end: addDays(followingDate(due, this.c.cadence), -tolerance),
    };
    this.windows.set(due, window);
    return window;
  }

  /** The end of a date's own payment window: the following date's tolerance before it. */
  windowEnd(due: string): string {
    return this.window(due).end;
  }

  /** Whether a payment up to `day` falls in a date's own window, early part included. */
  paidInWindow(due: string, day: string): boolean {
    const { from, end } = this.window(due);
    return this.c.payments.some((p) => p.date <= day && p.date >= from && p.date < end);
  }

  /**
   * The series is alive on `day`: a payment within the last period, whichever date it was for, or
   * a date on the schedule paid within its own window while `day` is still within detection's
   * tolerance after the date that follows it. Only the second reading carries a tolerance, and it
   * counts from the scheduled date, as detection's line does (D-129, call 1: a lapsed series steps
   * on from each estimate, never from its payment); the first reading's period runs from the
   * payment. So a current series whose latest date passed unpaid is still followed, and a late
   * payment never keeps a stopped series alive across a short month.
   */
  alive(day: string): boolean {
    const known = this.alives.get(day);
    if (known !== undefined) return known;
    const { c } = this;
    const tolerance = cadenceToleranceDays(c.cadence);
    const alive =
      c.payments.some((p) => p.date <= day && followingDate(p.date, c.cadence) > day) ||
      c.schedule.some(
        (due) => this.paidInWindow(due, day) && addDays(followingDate(due, c.cadence), tolerance) >= day,
      );
    this.alives.set(day, alive);
    return alive;
  }
}

/** (a) Nothing counted twice: no date twice, no payment twice, no bill whose own payment is spending. */
function doubleCounts(r: Reading, day: string, bills: UpcomingBills): string[] {
  const { c } = r;
  const found: string[] = [];
  const dates = bills.due.map((b) => b.dueOn);
  if (new Set(dates).size !== dates.length) found.push(`a date counted twice: ${dates.join(' ')}`);
  if (new Set(bills.paidTodayIds).size !== bills.paidTodayIds.length) found.push('a payment taken twice');
  for (const id of bills.paidTodayIds) {
    if (c.payments.find((p) => p.id === id)?.date !== day) found.push(`${id} is not a payment of today`);
  }
  for (const due of dates) {
    const own = c.payments.filter((p) => p.date <= day && p.date >= due && p.date < r.windowEnd(due));
    if (own.some((p) => p.date < day || !bills.paidTodayIds.includes(p.id))) {
      found.push(`${due} counted though paid on ${own.map((p) => p.date).join(' ')}`);
    }
  }
  return found;
}

/**
 * (b) Alive means counted: every date to payday with no payment in its window, at the least, and
 * the latest passed date while its own window is open and it is unpaid (a late bill counts until it
 * is paid).
 */
function aliveButShort(r: Reading, day: string, bills: UpcomingBills): string[] {
  const { c } = r;
  if (!r.alive(day)) return [];
  const open = (due: string) => (due >= day ? due < c.nextPayday : r.windowEnd(due) > day);
  const owed = c.schedule.filter((due) => open(due) && !r.paidInWindow(due, day));
  if (bills.due.length >= owed.length) return [];
  const counted = bills.due.map((b) => b.dueOn).join(' ') || 'nothing';
  return [`alive but counts ${counted}, while ${owed.join(' ')} are owed`];
}

function onDay(r: Reading, day: string): string[] {
  const bills = r.billsOn(day);
  return [...doubleCounts(r, day, bills), ...aliveButShort(r, day, bills)].map((v) => `${day}: ${v}`);
}

/**
 * The day an unpaid date leaves the lapsed walk's two periods (D-129, engineering call 2): from then
 * on it is taken as paid, and a payment just before the date after it reads as that date's own.
 */
function unpaidDateLeftTheWalk(r: Reading, missed: string, day: string, nextDay: string): boolean {
  const start = walkStart(r.c, missed, day);
  return walkStart(r.c, missed, nextDay) !== start && !r.paidInWindow(start, nextDay);
}

/**
 * Where the lapsed walk starts on `day`, read off the case's own schedule rather than the code under
 * test: the first date from `missed` whose date two on is on or after `day`.
 */
function walkStart(c: BillCase, missed: string, day: string): string {
  const from = c.schedule.indexOf(missed);
  if (from === -1) throw new Error(`seed ${c.seed}: ${missed} is not on the schedule`);
  for (let i = from; i < c.schedule.length; i += 1) {
    const twoOn = c.schedule[i + 2];
    if (twoOn === undefined || twoOn >= day) return c.schedule[i] ?? missed;
  }
  return missed;
}

/**
 * (c) Steady day to day: with no new payment and the series alive, what counts only drops by the
 * bills that were paid the day before (they are spending now), or on the day an unpaid date leaves
 * the walk's two periods. Followed for a lapsed series only, whose statement does not change from
 * one day to the next.
 */
function dayToDay(r: Reading, missed: string): string[] {
  const { c } = r;
  const found: string[] = [];
  let day = c.today;
  for (let step = 0; step < DAYS_FOLLOWED; step += 1) {
    const nextDay = addDays(day, 1);
    if (nextDay >= c.nextPayday) break;
    found.push(...onDay(r, nextDay));
    const before = r.billsOn(day);
    const after = r.billsOn(nextDay);
    const explained =
      c.payments.some((p) => p.date === nextDay) ||
      !r.alive(nextDay) ||
      unpaidDateLeftTheWalk(r, missed, day, nextDay);
    if (!explained && after.due.length < before.due.length - before.paidTodayIds.length) {
      const was = before.due.map((b) => b.dueOn).join(' ');
      const now = after.due.map((b) => b.dueOn).join(' ') || 'nothing';
      found.push(`${nextDay}: dropped from ${was} to ${now} with no new payment`);
    }
    day = nextDay;
  }
  return found;
}

/** Every property broken by the case, each naming the seed that replays it. */
export function violations(c: BillCase): string[] {
  const missed = c.charge.lateSince;
  const state = missed === null ? 'current' : `lapsed since ${missed}`;
  const r = new Reading(c);
  const found = [...onDay(r, c.today), ...(missed === null ? [] : dayToDay(r, missed))];
  const paid = c.payments.map((p) => p.date).join(' ');
  return found.map(
    (v) => `seed ${c.seed} (${c.cadence}, ${state}, payday ${c.nextPayday}, paid ${paid}): ${v}`,
  );
}

/** How many of these seeds' cases have each cadence. */
export function cadenceCounts(seeds: readonly number[]): Record<ChargeCadence, number> {
  const counts: Record<ChargeCadence, number> = { weekly: 0, monthly: 0, quarterly: 0, yearly: 0 };
  for (const seed of seeds) counts[billCase(seed).cadence] += 1;
  return counts;
}
