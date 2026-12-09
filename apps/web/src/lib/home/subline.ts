/**
 * What the Safe to spend card shows (Home and Plan): the figure (whole rupees, cut down by the
 * server) with two short facts under it (D-039) and the server's one-line explanation; or, before
 * the first payday, no figure and only that line (D-129). Pure.
 */
import { formatMoneyWhole } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { AccountSummary, SafeToSpend } from '@nett/server/contracts.ts';
import { formatShortDate } from '@/lib/format/dates';

type SafeCycle = NonNullable<SafeToSpend['cycle']>;

const ACCOUNT_KINDS: ReadonlySet<AccountSummary['kind']> = new Set(['bank', 'credit_card', 'wallet']);

/**
 * Whether the person has added a bank account, card or wallet: every workspace starts with only
 * the cash wallet. Home offers "Add an account" only when not, and never to someone who has one,
 * whether Nett knows that account from a statement or only from SMS (D-129).
 */
export function hasAddedAccounts(places: readonly Pick<AccountSummary, 'kind'>[]): boolean {
  return places.some((p) => ACCOUNT_KINDS.has(p.kind));
}

export interface HeroSubline {
  /** 'Rs 146,493 left · 24 days to 26 Dec' */
  facts: string;
  /** The one-line explanation, shown on request. */
  detail: string;
}

export type SafeToSpendCard =
  /** No figure: the line says why (the server words it for someone with or without accounts). */
  | { kind: 'no_payday'; line: string }
  | { kind: 'figure'; today: Money; overBy: Money | null; subline: HeroSubline };

function atLeastZero(m: Money): Money {
  return m.minor < 0 ? { minor: 0, currency: m.currency } : m;
}

function timeLeft(c: SafeCycle, today: string): string {
  if (today > c.endsOn) return 'payday is late';
  if (c.daysLeft <= 1) return '1 day, ends today';
  return `${c.daysLeft} days to ${formatShortDate(c.endsOn, today)}`;
}

export function heroSubline(c: SafeCycle, explanation: string, today: string): HeroSubline {
  return {
    facts: `${formatMoneyWhole(atLeastZero(c.remaining))} left · ${timeLeft(c, today)}`,
    detail: explanation,
  };
}

export function safeToSpendCard(safe: SafeToSpend, today: string): SafeToSpendCard {
  if (safe.state === 'no_payday' || safe.cycle === null) return { kind: 'no_payday', line: safe.explanation };
  return {
    kind: 'figure',
    today: safe.today,
    overBy: safe.overBy,
    subline: heroSubline(safe.cycle, safe.explanation, today),
  };
}
