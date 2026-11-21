/** Goal targets, saving rate and projected date (ARCHITECTURE.md §5.9). */
import { formatMoney, roundHalfEven } from '../money.ts';
import type { Currency, Minor } from '../types.ts';
import { addMonths, daysBetween, PlanningError } from './dates.ts';
import { formatMonthYear } from './format.ts';

/** Saving rate is averaged over at most this many complete cycles. */
export const SAVING_RATE_CYCLES = 3;
/** Projections further out than this are not dates anyone can plan with: shown as "over 100 years". */
export const MAX_PROJECTION_MONTHS = 1200;

export interface GoalTargetInput {
  targetMode: 'fixed' | 'per_unit';
  targetMinor?: Minor | null;
  unitPriceMinor?: Minor | null;
  quantityMilli?: number | null;
  /** Save only this share (1-10000 bps), e.g. a 20 % deposit. */
  depositBps: number | null;
}

function safe(n: bigint, what: string): Minor {
  const v = Number(n);
  if (!Number.isSafeInteger(v)) throw new PlanningError(`${what} is out of range`);
  return v;
}

/**
 * fixed → target_minor; per_unit → unit_price × quantity_milli / 1000 (half-even, the moving
 * target). With deposit_bps the saving target is that share of the full price (half-even).
 */
function fullPrice(input: GoalTargetInput): bigint {
  if (input.targetMode === 'fixed') {
    if (input.targetMinor === null || input.targetMinor === undefined) {
      throw new PlanningError('fixed goal needs a target');
    }
    return BigInt(input.targetMinor);
  }
  const price = input.unitPriceMinor;
  const qty = input.quantityMilli;
  if (price === null || price === undefined || qty === null || qty === undefined) {
    throw new PlanningError('per-unit goal needs a unit price and a quantity');
  }
  return roundHalfEven(BigInt(price) * BigInt(qty), 1000n);
}

export function goalTarget(input: GoalTargetInput): { fullPriceMinor: Minor; targetMinor: Minor } {
  const full = fullPrice(input);
  const target = input.depositBps === null ? full : roundHalfEven(full * BigInt(input.depositBps), 10_000n);
  return { fullPriceMinor: safe(full, 'goal price'), targetMinor: safe(target, 'goal target') };
}

/**
 * Average net inflow per cycle over the given complete cycles (the caller passes the last ≤ 3),
 * truncated toward zero. Null with no history: the caller falls back to the plan's savings.
 */
export function averageSavingRate(netInflows: readonly Minor[]): Minor | null {
  if (netInflows.length > SAVING_RATE_CYCLES) throw new PlanningError(`at most ${SAVING_RATE_CYCLES} cycles`);
  if (netInflows.length === 0) return null;
  const sum = netInflows.reduce((a, b) => a + BigInt(b), 0n);
  return safe(sum / BigInt(netInflows.length), 'saving rate') || 0;
}

export interface ProjectionInput {
  today: string;
  targetMinor: Minor;
  savedMinor: Minor;
  monthlyRateMinor: Minor;
}

/** ceil((target − saved) / rate): 0 once reached; null when rate ≤ 0 (never reached). */
export function monthsToGoal(input: Omit<ProjectionInput, 'today'>): number | null {
  const left = BigInt(input.targetMinor) - BigInt(input.savedMinor);
  if (left <= 0n) return 0;
  if (input.monthlyRateMinor <= 0) return null;
  const rate = BigInt(input.monthlyRateMinor);
  return safe((left + rate - 1n) / rate, 'months to goal');
}

/**
 * today + ceil((target − saved) / rate) months; today once reached; null when rate ≤ 0 or the
 * date is more than MAX_PROJECTION_MONTHS away.
 */
export function projectedDate(input: ProjectionInput): string | null {
  const months = monthsToGoal(input);
  if (months === null || months > MAX_PROJECTION_MONTHS) return null;
  return addMonths(input.today, months);
}

/** saved / target in basis points, clamped to 0-10000 (a zero target counts as reached). */
export function goalProgressBps(savedMinor: Minor, targetMinor: Minor): number {
  if (targetMinor <= 0) return 10_000;
  if (savedMinor <= 0) return 0;
  return Math.min(10_000, Number((BigInt(savedMinor) * 10_000n) / BigInt(targetMinor)));
}

/** null without a target date; reached → true; no projection → false; else projected ≤ target. */
export function goalOnTrack(input: {
  projectedDate: string | null;
  targetDate: string | null;
  reached: boolean;
}): boolean | null {
  if (input.targetDate === null) return null;
  if (input.reached) return true;
  if (input.projectedDate === null) return false;
  return daysBetween(input.projectedDate, input.targetDate) >= 0;
}

export interface GoalExplanationInput {
  currency: Currency;
  monthlyRateMinor: Minor;
  projectedDate: string | null;
  reached: boolean;
  /** The rate is the plan's savings amount (no complete cycles yet), not observed history. */
  fromPlan: boolean;
}

/** 'At Rs 45,000.00 a month you reach it in Aug 2028.' */
export function explainGoal(input: GoalExplanationInput): string {
  if (input.reached) return 'You have saved enough for it.';
  const rate = formatMoney({ minor: Math.abs(input.monthlyRateMinor), currency: input.currency });
  if (input.monthlyRateMinor < 0) return `Its savings shrank by ${rate} a month lately, so there is no date.`;
  if (input.monthlyRateMinor === 0) {
    return 'Nothing is going toward it yet, so there is no date. Set a savings plan to get one.';
  }
  if (input.projectedDate === null) return `At ${rate} a month it would take more than 100 years.`;
  const when = formatMonthYear(input.projectedDate);
  return input.fromPlan
    ? `At your planned ${rate} a month you reach it in ${when}.`
    : `At ${rate} a month you reach it in ${when}.`;
}
