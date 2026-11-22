/**
 * Money-in questions (an unidentified credit, §6.1): the best guess and what else to offer.
 *
 * Best guess, first that applies: an own place the description names → a person (payee alias,
 * then one who owes exactly this amount (D-025), then a full-name match) → an income source whose
 * profile matches → "Sold something" for a one-off large credit → Other income. Salary is never
 * the guess without an income-profile match, and "Sold something (not income)" is always offered.
 */
import type { Money } from '../types.ts';
import {
  incomeChoice,
  fullNameMatches,
  ownPlaceChoices,
  personChoice,
  transferChoice,
  uniqueById,
} from './choices.ts';
import type { MovementFacts, Named, OptionPool } from './choices.ts';
import type { Choice } from './options.ts';

/** What the planner found in the description but could not act on by itself. */
export interface MoneyInSignals {
  /** Own places the description names by alias (several, so the planner paired none). */
  ownPlaces?: readonly Named[];
  /** People the description names by payee alias (several, or an existing transaction re-asked). */
  people?: readonly Named[];
  /** Income sources whose profile matches: payer pattern, or expected amount ±15 % near the expected day. */
  incomeSources?: readonly Named[];
}

/** Money in at least this many times the largest salary is a one-off. */
export const ONE_OFF_SALARY_MULTIPLE = 3;
/** With no salary known, money in of at least Rs 500,000.00 is a one-off. */
export const ONE_OFF_FLOOR: Money = { minor: 50_000_000, currency: 'LKR' };

/** Records the credit against Asset sales (kind asset_sale): never income, never a rule. */
export const SOLD_SOMETHING: Choice = {
  label: 'Sold something (not income)',
  action: { type: 'asset_sale' },
  rulable: false,
};

/**
 * A one-off large credit: at least 3× the largest salary (same currency only), or, when no salary
 * is known, at least Rs 500,000.00 (LKR credits only).
 */
export function isOneOffCredit(amount: Money, largestSalary: Money | null | undefined): boolean {
  if (largestSalary && largestSalary.minor > 0) {
    return (
      largestSalary.currency === amount.currency &&
      amount.minor >= largestSalary.minor * ONE_OFF_SALARY_MULTIPLE
    );
  }
  return amount.currency === ONE_OFF_FLOOR.currency && amount.minor >= ONE_OFF_FLOOR.minor;
}

/**
 * The choices that need no signal: "Sold something" and Other income, the sale first for a one-off
 * large credit. Every money-in question offers both.
 */
export function neutralChoices(amount: Money, pool: OptionPool): Choice[] {
  const otherIncome = pool.incomeSources.filter((s) => s.role === 'other_income').map((s) => incomeChoice(s));
  return isOneOffCredit(amount, pool.largestSalary)
    ? [SOLD_SOMETHING, ...otherIncome]
    : [...otherIncome, SOLD_SOMETHING];
}

export interface MoneyInInput {
  facts: MovementFacts;
  pool: OptionPool;
  signals?: MoneyInSignals;
  /** A caller's guess (e.g. history); ranks first. */
  guess?: Choice | null;
  /** The credited place (never offered as the other side of a transfer). */
  placeId: string | null;
}

/**
 * Choices for money in, best guess first. At most two signal-backed choices lead, so "Sold
 * something" always lands within the four options buildOptions keeps.
 */
export function moneyInChoices(input: MoneyInInput): Choice[] {
  const { facts, pool, placeId } = input;
  const signals = input.signals ?? {};
  const amount = facts.amount.minor;
  const exact = pool.people.filter((p) => p.owesMeMinor === amount);
  const named = pool.people.filter((p) => fullNameMatches(p.name, facts.counterparty));
  const owing = pool.people.filter((p) => (p.owesMeMinor ?? 0) >= amount);
  const signalled: Choice[] = [
    ...(input.guess ? [input.guess] : []),
    ...(signals.ownPlaces ?? []).filter((p) => p.id !== placeId).map((p) => transferChoice(p, 'in')),
    ...uniqueById([...(signals.people ?? []), ...exact, ...named]).map((p) => personChoice(p, 'in')),
    ...(signals.incomeSources ?? []).map((s) => incomeChoice(s)),
  ];
  return [
    ...signalled.slice(0, 2),
    ...neutralChoices(facts.amount, pool),
    ...owing.map((p) => personChoice(p, 'in')),
    ...ownPlaceChoices(pool, facts, placeId, 1),
    ...pool.incomeSources.slice(0, 2).map((s) => incomeChoice(s)),
  ];
}
