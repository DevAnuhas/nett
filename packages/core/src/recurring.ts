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

function nextOnSchedule(
  evidence: readonly ChargeObservation[],
  today: string,
  cadence: Cadence,
  anchor: string,
): string | null {
  const calendar = (index: number) => cadence.expected(anchor, index);
  const schedules =
    cadence.label === 'weekly' ? [calendar] : [calendar, (index: number) => monthEnd(calendar(index))];
  const choices = schedules.flatMap((expected) => {
    const distances = evidence.map(({ date }, i) => Math.abs(daysBetween(expected(i), date)));
    if (distances.some((days) => days > cadence.toleranceDays)) return [];
    const next = expected(evidence.length);
    if (daysBetween(next, today) > cadence.toleranceDays) return [];
    return [{ next, drift: distances.reduce((sum, days) => sum + days, 0) }];
  });
  return choices.toSorted((a, b) => a.drift - b.drift)[0]?.next ?? null;
}

function matchingCadence(
  rows: readonly ChargeObservation[],
  today: string,
  cadence: Cadence,
): RecurringChargePattern | null {
  if (rows.length < cadence.evidenceCount) return null;
  const evidence = rows.slice(-cadence.evidenceCount);
  const [first] = evidence;
  if (first === undefined) return null;
  if (new Set(evidence.map(({ date }) => date)).size !== evidence.length) return null;
  const nextExpected = nextOnSchedule(evidence, today, cadence, first.date);
  if (nextExpected === null) return null;
  return {
    amount: first.amount,
    merchant: first.merchant,
    cadence: cadence.label,
    evidence: evidence.map(({ id, date }) => ({ id, date })),
    nextExpected,
  };
}

export function detectRecurringCharges(
  observations: readonly ChargeObservation[],
  today: string,
): RecurringChargePattern[] {
  if (!isIsoDate(today)) return [];
  const patterns: RecurringChargePattern[] = [];
  for (const group of observationsBySeries(observations, today)) {
    const byDate = group.toSorted((left, right) => left.date.localeCompare(right.date));
    for (const cadence of CADENCES) {
      const pattern = matchingCadence(byDate, today, cadence);
      if (pattern === null) continue;
      patterns.push(pattern);
      break;
    }
  }
  return patterns.toSorted(
    (left, right) =>
      left.nextExpected.localeCompare(right.nextExpected) || left.merchant.localeCompare(right.merchant),
  );
}
