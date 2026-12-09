/**
 * What the Safe to spend card shows (Home and Plan): the figure (whole rupees, cut down by the
 * server) with two short facts under it (D-039) and the server's one-line explanation; or, before
 * the first payday, no figure and only that line (D-129). Pure.
 */
import { formatMoneyWhole } from '@nett/core/money.ts';
import { amountParts } from '@/lib/format/amount';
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

/** A currency prefix ("Rs", "USD") before its figure: the space after it must never break. */
const PREFIX_THEN_FIGURE = /\b(?<prefix>Rs|[A-Z]{3}) (?=[\d−-])/gu;

/** The same text with a no-break space between each currency and its figure, so no line splits an amount. */
export function keepAmountsWhole(text: string): string {
  return text.replaceAll(PREFIX_THEN_FIGURE, '$<prefix>\u00A0');
}

/** Digits that fit the full hero on a 320 px phone; more step down a size, more again another. */
const HERO_DIGITS = 6;
const HERO_MD_DIGITS = 7;

/**
 * The hero size for a figure: full up to six digits, smaller for seven, smaller again for eight or
 * more, so a long figure is never clipped or split (shown cents count as a digit more).
 */
export function heroAmountSize(value: Money): 'hero' | 'hero-md' | 'hero-sm' {
  const parts = amountParts(value, 'never');
  const digits = parts.integer.replaceAll(/\D/gu, '').length + (/[1-9]/u.test(parts.fraction) ? 1 : 0);
  if (digits <= HERO_DIGITS) return 'hero';
  return digits <= HERO_MD_DIGITS ? 'hero-md' : 'hero-sm';
}

export function safeToSpendCard(safe: SafeToSpend, today: string): SafeToSpendCard {
  if (safe.state === 'no_payday' || safe.cycle === null) {
    return { kind: 'no_payday', line: keepAmountsWhole(safe.explanation) };
  }
  const subline = heroSubline(safe.cycle, safe.explanation, today);
  return {
    kind: 'figure',
    today: safe.today,
    overBy: safe.overBy,
    subline: { facts: keepAmountsWhole(subline.facts), detail: keepAmountsWhole(subline.detail) },
  };
}
