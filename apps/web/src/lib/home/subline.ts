/**
 * The line under the Safe to spend hero: two short facts, in whole rupees (the hero itself is
 * exact). The "after savings and set-asides" qualifier goes behind a disclosure (`detail`). Pure.
 */
import { formatMoneyWhole } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { SafeToSpend } from '@nett/server/contracts.ts';
import { formatShortDate } from '@/lib/format/dates';

export interface HeroSubline {
  /** 'Rs 146,493 left · 24 days to 26 Dec' */
  facts: string;
  /** What the facts leave out, shown on request. */
  detail: string;
}

function atLeastZero(m: Money): Money {
  return m.minor < 0 ? { minor: 0, currency: m.currency } : m;
}

function timeLeft(c: NonNullable<SafeToSpend['cycle']>, today: string): string {
  if (today > c.endsOn) return 'payday is late';
  if (c.daysLeft <= 1) return '1 day, ends today';
  return `${c.daysLeft} days to ${formatShortDate(c.endsOn, today)}`;
}

export function heroSubline(
  safe: Pick<SafeToSpend, 'cycle' | 'spendableBalance'>,
  today: string,
): HeroSubline {
  const c = safe.cycle;
  if (c === null) {
    return {
      facts: `${formatMoneyWhole(atLeastZero(safe.spendableBalance))} to spend · no payday yet`,
      detail: 'Shared over 30 days until nett sees a payday.',
    };
  }
  return {
    facts: `${formatMoneyWhole(atLeastZero(c.remaining))} left · ${timeLeft(c, today)}`,
    detail:
      today > c.endsOn
        ? 'Left of the last cycle after savings and set-asides, until money comes in.'
        : 'After savings and set-asides.',
  };
}
