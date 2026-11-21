/** Holding valuations (ARCHITECTURE.md §5.9). Exact integer maths with half-even rounding. */
import { exponent, roundHalfEven } from '../money.ts';
import type { Currency, Minor } from '../types.ts';
import { daysBetween, PlanningError } from './dates.ts';

/** An MMF price older than this many days is stale. */
export const PRICE_STALE_DAYS = 7;
const DAYS_PER_YEAR = 365n;

function safe(n: bigint, what: string): Minor {
  const v = Number(n);
  if (!Number.isSafeInteger(v)) throw new PlanningError(`${what} is out of range`);
  return v;
}

/**
 * units × price in minor units: units_micro × price_micro / 10^(12 − exponent), half-even
 * (= / 1e10 for two-decimal currencies such as LKR).
 */
export function mmfValueMinor(unitsMicro: number, priceMicro: number, currency: Currency): Minor {
  if (!Number.isSafeInteger(unitsMicro) || !Number.isSafeInteger(priceMicro)) {
    throw new PlanningError('units and price must be safe integers');
  }
  const exp = exponent(currency);
  return safe(
    roundHalfEven(BigInt(unitsMicro) * BigInt(priceMicro), 10n ** BigInt(12 - exp)),
    'holding value',
  );
}

export interface FixedDepositInput {
  principalMinor: Minor;
  rateBps: number;
  startDate: string;
  maturityDate: string;
  onDate: string;
}

/**
 * Principal + simple interest principal × rate_bps × days / (10000 × 365), half-even, where days
 * runs from the start date to onDate and stops at maturity.
 */
export function fdValueMinor(input: FixedDepositInput): Minor {
  const term = daysBetween(input.startDate, input.maturityDate);
  if (term < 0) throw new PlanningError('maturity before start');
  const days = Math.min(Math.max(0, daysBetween(input.startDate, input.onDate)), term);
  const interest = roundHalfEven(
    BigInt(input.principalMinor) * BigInt(input.rateBps) * BigInt(days),
    10_000n * DAYS_PER_YEAR,
  );
  return safe(BigInt(input.principalMinor) + interest, 'deposit value');
}

/** True when there is no price or the latest is more than PRICE_STALE_DAYS old. */
export function isPriceStale(asOf: string | null, today: string): boolean {
  return asOf === null || daysBetween(asOf, today) > PRICE_STALE_DAYS;
}

/** Days until maturity; 0 on and after the maturity date. */
export function daysToMaturity(maturityDate: string, today: string): number {
  return Math.max(0, daysBetween(today, maturityDate));
}
