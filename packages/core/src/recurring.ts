/** Deterministic recurring-charge suggestions. All dates are local ledger dates and money is exact. */
import { addDays, addMonths, daysBetween, isIsoDate } from './planning/dates.ts';
import { normalizeMerchant } from './parsers/merchant.ts';
import type { Money } from './types.ts';

export interface ChargeObservation {
  id: string;
  merchant: string;
  date: string;
  amount: Money;
  description: string;
}

export type ChargeCadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export interface RecurringChargePattern {
  merchant: string;
  amount: Money;
  cadence: ChargeCadence;
  evidence: { id: string; date: string }[];
  nextExpected: string;
}

interface Cadence {
  label: ChargeCadence;
  evidenceCount: number;
  toleranceDays: number;
  expected: (anchor: string, offset: number) => string;
}

const CADENCES: readonly Cadence[] = [
  {
    label: 'weekly',
    evidenceCount: 5,
    toleranceDays: 1,
    expected: (anchor, offset) => addDays(anchor, 7 * offset),
  },
  {
    label: 'monthly',
    evidenceCount: 4,
    toleranceDays: 2,
    expected: (anchor, offset) => addMonths(anchor, offset),
  },
  {
    label: 'quarterly',
    evidenceCount: 3,
    toleranceDays: 2,
    expected: (anchor, offset) => addMonths(anchor, 3 * offset),
  },
  {
    label: 'yearly',
    evidenceCount: 3,
    toleranceDays: 3,
    expected: (anchor, offset) => addMonths(anchor, 12 * offset),
  },
];

/** The most days any cadence lets a charge sit from its expected date (how early a payment may come). */
export const WIDEST_TOLERANCE_DAYS = Math.max(...CADENCES.map((c) => c.toleranceDays));

function cadenceOf(label: ChargeCadence): Cadence {
  const cadence = CADENCES.find((c) => c.label === label);
  if (cadence === undefined) throw new RangeError(`unknown cadence: ${label}`);
  return cadence;
}

/** The date one cadence on from `date` (a month step keeps the day, clamped to a shorter month). */
export function followingDate(date: string, cadence: ChargeCadence): string {
  return cadenceOf(cadence).expected(date, 1);
}

/** How many days a charge may sit from its expected date and still be that charge (as detection allows). */
export function cadenceToleranceDays(cadence: ChargeCadence): number {
  return cadenceOf(cadence).toleranceDays;
}

const CONSUMABLE =
  /\b(?:top[\p{White_Space}\p{Pd}]*ups?|recharges?|reloads?|airtime|prepaid|stored[\s-]+value|wallet[\s-]+loads?)\b/iu;

function canObserve(value: ChargeObservation, today: string): boolean {
  return (
    value.merchant.trim().length > 0 &&
    Number.isSafeInteger(value.amount.minor) &&
    value.amount.minor > 0 &&
    isIsoDate(value.date) &&
    value.date <= today &&
    !CONSUMABLE.test(`${value.merchant} ${value.description}`.normalize('NFKC'))
  );
}

function observationsBySeries(
  observations: readonly ChargeObservation[],
  today: string,
): ChargeObservation[][] {
  const series = new Map<string, ChargeObservation[]>();
  const seen = new Set<string>();
  for (const observation of observations) {
    if (seen.has(observation.id) || !canObserve(observation, today)) continue;
    const merchant = normalizeMerchant(observation.merchant);
    if (merchant.length === 0) continue;
    seen.add(observation.id);
    const charge = { ...observation, merchant };
    const key = JSON.stringify([merchant, charge.amount.currency, charge.amount.minor]);
    const group = series.get(key);
    if (group === undefined) series.set(key, [charge]);
    else group.push(charge);
  }
  return [...series.values()];
}

function monthEnd(date: string): string {
  const nextMonth = addMonths(`${date.slice(0, 7)}-01`, 1);
  return addDays(nextMonth, -1);
}

interface ScheduleFit {
  next: string;
  /** The next charge is overdue by more than the cadence allows: the series has missed it. */
  lapsed: boolean;
  drift: number;
}

/** The schedule the evidence fits best, a current one before a lapsed one; null when none fits. */
function fitSchedule(
  evidence: readonly ChargeObservation[],
  today: string,
  cadence: Cadence,
  anchor: string,
): ScheduleFit | null {
  const calendar = (index: number) => cadence.expected(anchor, index);
  const schedules =
    cadence.label === 'weekly' ? [calendar] : [calendar, (index: number) => monthEnd(calendar(index))];
  const fits = schedules.flatMap((expected) => {
    const distances = evidence.map(({ date }, i) => Math.abs(daysBetween(expected(i), date)));
    if (distances.some((days) => days > cadence.toleranceDays)) return [];
    const next = expected(evidence.length);
    const lapsed = daysBetween(next, today) > cadence.toleranceDays;
    return [{ next, lapsed, drift: distances.reduce((sum, days) => sum + days, 0) }];
  });
  return fits.toSorted((a, b) => Number(a.lapsed) - Number(b.lapsed) || a.drift - b.drift)[0] ?? null;
}

/** A series the evidence fits: current (a plausible next charge) or lapsed (it missed one). */
export interface RecurringSeries extends RecurringChargePattern {
  /** True when the next charge is overdue past the cadence's tolerance; nextExpected is the one missed. */
  lapsed: boolean;
}

function matchingCadence(
  rows: readonly ChargeObservation[],
  today: string,
  cadence: Cadence,
): RecurringSeries | null {
  if (rows.length < cadence.evidenceCount) return null;
  const evidence = rows.slice(-cadence.evidenceCount);
  const [first] = evidence;
  if (first === undefined) return null;
  if (new Set(evidence.map(({ date }) => date)).size !== evidence.length) return null;
  const fit = fitSchedule(evidence, today, cadence, first.date);
  if (fit === null) return null;
  return {
    amount: first.amount,
    merchant: first.merchant,
    cadence: cadence.label,
    evidence: evidence.map(({ id, date }) => ({ id, date })),
    nextExpected: fit.next,
    lapsed: fit.lapsed,
  };
}

/**
 * Every series the evidence fits, current or lapsed: the first cadence with a current schedule,
 * else the first with a lapsed one. Safe to spend reads it for confirmed series, so a bill that
 * missed its date still counts (D-129); suggestions never offer a lapsed series.
 */
export function detectRecurringSeries(
  observations: readonly ChargeObservation[],
  today: string,
): RecurringSeries[] {
  if (!isIsoDate(today)) return [];
  const found: RecurringSeries[] = [];
  for (const group of observationsBySeries(observations, today)) {
    const byDate = group.toSorted((left, right) => left.date.localeCompare(right.date));
    const fits = CADENCES.flatMap((cadence) => matchingCadence(byDate, today, cadence) ?? []);
    const best = fits.find((fit) => !fit.lapsed) ?? fits[0];
    if (best !== undefined) found.push(best);
  }
  return found.toSorted(
    (left, right) =>
      left.nextExpected.localeCompare(right.nextExpected) || left.merchant.localeCompare(right.merchant),
  );
}

/** The series a person can be asked to confirm: only those whose next charge is still plausible. */
export function detectRecurringCharges(
  observations: readonly ChargeObservation[],
  today: string,
): RecurringChargePattern[] {
  return detectRecurringSeries(observations, today).flatMap(({ lapsed, ...pattern }) =>
    lapsed ? [] : [pattern],
  );
}
