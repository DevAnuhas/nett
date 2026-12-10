/**
 * Pay cycles and the savings proposal (ARCHITECTURE.md §5.8): when income lands, which salary
 * source it is, whether it opens a new cycle, when that cycle ends and what to move to savings.
 */
import { exponent } from '../money.ts';
import type { Currency, Minor, Money, SystemRole } from '../types.ts';
import { addDays, daysBetween, daysInMonth, PlanningError } from './dates.ts';

/** A cycle never opens within this many days of another cycle's start (one payday, one cycle). */
export const CYCLE_DEDUPE_DAYS = 10;
/** Income within ±15 % of a salary source's expected amount counts as that salary. */
export const EXPECTED_TOLERANCE_PERCENT = 15;
export const MIN_CYCLE_DAYS = 7;
export const MAX_CYCLE_DAYS = 45;

const DATE_PARTS = /^(?<year>\d{4})-(?<month>\d{2})-\d{2}$/u;

function paydayIn(year: number, month: number, expectedDay: number): string {
  const day = Math.min(expectedDay, daysInMonth(year, month));
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthIndex(date: string): number {
  const g = DATE_PARTS.exec(date)?.groups;
  if (!g) throw new PlanningError(`not a date: ${JSON.stringify(date)}`);
  return Number(g.year) * 12 + Number(g.month) - 1;
}

function assertExpectedDay(expectedDay: number): void {
  if (!Number.isInteger(expectedDay) || expectedDay < 1 || expectedDay > 31) {
    throw new PlanningError(`expected day must be 1-31: ${expectedDay}`);
  }
}

function paydayAt(index: number, expectedDay: number): string {
  const year = Math.floor(index / 12);
  return paydayIn(year, index - year * 12 + 1, expectedDay);
}

/**
 * The payday after the one this income belongs to. The income belongs to the expected payday
 * (expectedDay, clamped to short months) nearest to `startsOn` (ties: the earlier one, i.e. the
 * salary was late); the next payday is one month after that. So a salary a few days early or late
 * still makes a month-long cycle.
 */
export function nextPayday(startsOn: string, expectedDay: number): string {
  assertExpectedDay(expectedDay);
  const here = monthIndex(startsOn);
  let anchor = here - 1;
  let best = Number.POSITIVE_INFINITY;
  for (const index of [here - 1, here, here + 1]) {
    const distance = Math.abs(daysBetween(startsOn, paydayAt(index, expectedDay)));
    if (distance < best) {
      best = distance;
      anchor = index;
    }
  }
  return paydayAt(anchor + 1, expectedDay);
}

/**
 * The paydays around `today` for a payday on `expectedDay` of every month (clamped to short months):
 * the most recent on or before today, and the first after it. Unlike nextPayday, which places an
 * income that may land early or late, this reads the calendar only: onboarding's estimate and its
 * typed pay cycle (docs/onboarding.md §3-4).
 */
export function paydaysAround(
  today: string,
  expectedDay: number,
): { lastPayday: string; nextPayday: string } {
  assertExpectedDay(expectedDay);
  const here = monthIndex(today);
  const thisMonths = paydayAt(here, expectedDay);
  return thisMonths <= today
    ? { lastPayday: thisMonths, nextPayday: paydayAt(here + 1, expectedDay) }
    : { lastPayday: paydayAt(here - 1, expectedDay), nextPayday: thisMonths };
}

export interface CycleEndInput {
  startsOn: string;
  /** Salary source's expected day of month, if the user set one. */
  expectedDay: number | null;
  /** plan_settings.default_cycle_days (7-45). */
  defaultCycleDays: number;
}

/** ends_on = next expected payday − 1, or starts_on + default_cycle_days − 1. */
export function cycleEndDate(input: CycleEndInput): string {
  if (input.expectedDay !== null) return addDays(nextPayday(input.startsOn, input.expectedDay), -1);
  const days = input.defaultCycleDays;
  if (!Number.isInteger(days) || days < MIN_CYCLE_DAYS || days > MAX_CYCLE_DAYS) {
    throw new PlanningError(`default cycle length must be ${MIN_CYCLE_DAYS}-${MAX_CYCLE_DAYS} days: ${days}`);
  }
  return addDays(input.startsOn, days - 1);
}

/**
 * Income on `date` opens a cycle unless a cycle started within CYCLE_DEDUPE_DAYS of it (same
 * payday seen twice: SMS then statement, or a split salary) or a newer cycle already exists
 * (history imported later never reopens the past).
 */
export function shouldOpenCycle(date: string, existingStarts: readonly string[]): boolean {
  return existingStarts.every((start) => daysBetween(start, date) >= CYCLE_DEDUPE_DAYS);
}

export type SavingsMode = 'none' | 'fixed' | 'percent';

export interface SavingsProposalInput {
  mode: SavingsMode;
  /** Minor units (fixed) or basis points of the income (percent). */
  value: number;
  income: Money;
}

/**
 * What to move to savings on payday: fixed (as entered, never more than the income) or a
 * percentage in basis points of the income, rounded down to the whole rupee (major unit).
 */
export function proposeSavings(input: SavingsProposalInput): Minor {
  const { mode, value, income } = input;
  if (!Number.isSafeInteger(value) || value < 0) throw new PlanningError(`invalid savings value: ${value}`);
  if (mode === 'percent' && value > 10_000) throw new PlanningError(`percent above 100%: ${value} bps`);
  if (mode === 'none' || income.minor <= 0) return 0;
  if (mode === 'fixed') return Math.min(value, income.minor);
  const unit = 10n ** BigInt(exponent(income.currency));
  const raw = (BigInt(income.minor) * BigInt(value)) / 10_000n;
  return Number((raw / unit) * unit);
}

/** Upper-case, single spaces, trimmed: how payer patterns and descriptions are compared. */
export function normalizePattern(text: string): string {
  return text.toUpperCase().replaceAll(/\s+/gu, ' ').trim();
}

export interface SalaryProfile {
  accountId: string;
  isSalary: boolean;
  /** Normalised 'contains' pattern on the transaction description/merchant. */
  payerPattern: string | null;
  /** Expected amount in the owner's base currency. */
  expectedMinor: Minor | null;
}

export interface IncomeCandidate {
  /** The income place the transaction credits. */
  incomeAccountId: string;
  incomeRole: SystemRole | null;
  /** Income received (positive). */
  amount: Money;
  description: string;
  merchant: string | null;
}

function withinTolerance(amount: Minor, expected: Minor): boolean {
  return Math.abs(amount - expected) * 100 <= EXPECTED_TOLERANCE_PERCENT * expected;
}

/**
 * Which salary source this income is, or null when it is not salary (§5.8 "Income landing"):
 * - the income place's own profile decides when it has one (is_salary true → salary, false → not);
 * - interest is never salary;
 * - otherwise a salary profile whose payer pattern appears in the description/merchant (longest
 *   pattern wins), else one whose expected amount is within ±15 % (closest wins; same currency only).
 */
export function salaryProfileFor(
  candidate: IncomeCandidate,
  profiles: readonly SalaryProfile[],
  baseCurrency: Currency,
): SalaryProfile | null {
  if (candidate.amount.minor <= 0 || candidate.incomeRole === 'interest') return null;
  const own = profiles.find((p) => p.accountId === candidate.incomeAccountId);
  if (own) return own.isSalary ? own : null;
  const salaries = profiles
    .filter((p) => p.isSalary)
    .toSorted((a, b) => a.accountId.localeCompare(b.accountId));
  const text = normalizePattern(`${candidate.description} ${candidate.merchant ?? ''}`);
  const byPattern = salaries
    .filter(
      (p) =>
        p.payerPattern !== null &&
        p.payerPattern.length > 0 &&
        text.includes(normalizePattern(p.payerPattern)),
    )
    .toSorted((a, b) => (b.payerPattern?.length ?? 0) - (a.payerPattern?.length ?? 0));
  if (byPattern[0]) return byPattern[0];
  if (candidate.amount.currency !== baseCurrency) return null;
  const amount = candidate.amount.minor;
  const byAmount = salaries
    .filter(
      (p) => p.expectedMinor !== null && p.expectedMinor > 0 && withinTolerance(amount, p.expectedMinor),
    )
    .toSorted(
      (a, b) => Math.abs(amount - (a.expectedMinor ?? 0)) - Math.abs(amount - (b.expectedMinor ?? 0)),
    );
  return byAmount[0] ?? null;
}
