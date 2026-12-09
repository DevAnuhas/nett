/**
 * How fresh the figure on each place is, as chips (D-040): statements for bank
 * accounts and cards, the last count for cash, the price or valuation date for holdings. Any
 * date more than 7 days back turns the chip amber. Pure.
 */
import type { AccountSummary } from '@nett/server/contracts.ts';
import type { InvestmentView } from '@/lib/home/investments';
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

function valued(
  asOf: string,
  holdingKind: InvestmentView['holdingKind'] | null,
  today: string,
): FreshnessChip {
  const what = holdingKind === 'mmf' ? 'Price' : 'Value';
  // A price is a date, not a verification: a quiet chip until it is old.
  return {
    kind: isStale(asOf, today) ? 'stale' : 'neutral',
    label: `${what} as of ${formatShortDate(asOf, today)}`,
  };
}

/**
 * A fixed deposit has no price: its value is accrued from its own terms (principal, rate, start)
 * up to today, so that is its basis, with the date it matures (D-052). Never "as of" a
 * quote. When the maturity date is missing, it says so rather than guess.
 */
function accrued(maturesOn: string | null, today: string): FreshnessChip[] {
  let maturity = 'Maturity date unavailable';
  if (maturesOn !== null) {
    maturity = `${maturesOn < today ? 'Matured' : 'Matures'} ${formatShortDate(maturesOn, today)}`;
  }
  return [
    { kind: 'neutral', label: 'Accrued to today' },
    { kind: 'neutral', label: maturity },
  ];
}

type Holding = Pick<InvestmentView, 'holdingKind' | 'maturesOn'>;

/**
 * A statement place's chips. Where its balance is unknown the figure says "Balance unknown", so a
 * "No statement yet" chip would say it twice, on every such place (owner, 9 Dec 2026, N6). A
 * balance a typed starting figure anchors keeps the chip: there it is news.
 */
function statementChips(v: NonNullable<Place['verification']>, today: string): FreshnessChip[] {
  const chips = verificationChips(v, today);
  return v.balanceKnown ? chips : chips.filter((chip) => chip.kind !== 'unverified');
}

/** `holding`: what is behind an investment place (null when unknown or not an investment). */
export function freshnessChips(place: Place, holding: Holding | null, today: string): FreshnessChip[] {
  if (place.verification !== null) return statementChips(place.verification, today);
  if (place.kind === 'cash') return place.lastCountedOn === null ? [] : [counted(place.lastCountedOn, today)];
  if (place.kind !== 'investment') return [];
  if (holding?.holdingKind === 'fixed_deposit') return accrued(holding.maturesOn, today);
  return place.valueAsOf === null ? [] : [valued(place.valueAsOf, holding?.holdingKind ?? null, today)];
}
