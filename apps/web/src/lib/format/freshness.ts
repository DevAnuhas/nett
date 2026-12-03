/**
 * How fresh the figure on each place is, as chips (design review 2): statements for bank
 * accounts and cards, the last count for cash, the price or valuation date for holdings. Any
 * date more than 7 days back turns the chip amber. Pure.
 */
import type { AccountSummary, HoldingView } from '@nett/server/contracts.ts';
import { daysBetween, formatShortDate } from './dates.ts';
import { isStale } from './stale.ts';
import { verificationChips } from './verification.ts';
import type { VerificationChip } from './verification.ts';

export type FreshnessChip = VerificationChip | { kind: 'neutral'; label: string };

type Place = Pick<AccountSummary, 'kind' | 'verification' | 'lastCountedOn' | 'valueAsOf'>;

function counted(on: string, today: string): FreshnessChip {
  const days = daysBetween(on, today);
  let label = `Counted ${days} days ago`;
  if (days <= 0) label = 'Counted today';
  else if (days === 1) label = 'Counted yesterday';
  // A count is an exact anchor, like a statement: the verified look until it is old.
  return { kind: isStale(on, today) ? 'stale' : 'verified', label };
}

function valued(asOf: string, holdingKind: HoldingView['kind'] | null, today: string): FreshnessChip {
  const what = holdingKind === 'mmf' ? 'Price' : 'Value';
  // A price is a date, not a verification: a quiet chip until it is old.
  return {
    kind: isStale(asOf, today) ? 'stale' : 'neutral',
    label: `${what} as of ${formatShortDate(asOf, today)}`,
  };
}

/** `holdingKind`: the kind of holding behind an investment place (null when unknown). */
export function freshnessChips(
  place: Place,
  holdingKind: HoldingView['kind'] | null,
  today: string,
): FreshnessChip[] {
  if (place.verification !== null) return verificationChips(place.verification, today);
  if (place.kind === 'cash') return place.lastCountedOn === null ? [] : [counted(place.lastCountedOn, today)];
  // A fixed deposit's value follows from its terms: it has no as-of date, so no chip.
  if (place.kind === 'investment' && place.valueAsOf !== null && holdingKind !== 'fixed_deposit') {
    return [valued(place.valueAsOf, holdingKind, today)];
  }
  return [];
}
