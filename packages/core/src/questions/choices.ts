/**
 * The vocabulary movement questions share: what options can point at (the pool), the movement a
 * question is about, and the labelled choices built from them. Pure.
 */
import type { AccountKind, Money, SystemRole } from '../types.ts';
import type { Choice } from './options.ts';

export interface Named {
  id: string;
  name: string;
}

/** An income place; `role` marks the system ones ('interest', 'other_income'). */
export interface IncomeSource extends Named {
  role?: SystemRole | null;
}

/** Places the options can point at, each list ranked best first, plus the signals that rank them. */
export interface OptionPool {
  /** Spending categories, most used first. */
  categories: readonly Named[];
  /** People, with how much they owe me (+) in the subject's currency when known. */
  people: readonly (Named & { owesMeMinor?: number })[];
  /** Own money places (bank, card, cash, wallet). */
  ownPlaces: readonly (Named & { kind: AccountKind })[];
  /** Income sources, salary first. */
  incomeSources: readonly IncomeSource[];
  /**
   * The largest salary seen or expected (salary income profiles, base currency); null or absent
   * when no salary is known. Money in far above it is more likely a sale than income.
   */
  largestSalary?: Money | null;
}

/** The money movement a question is about. */
export interface MovementFacts {
  /** Positive amount. */
  amount: Money;
  direction: 'out' | 'in';
  date: string;
  /** Merchant or payee/payer name as printed, if any. */
  counterparty: string | null;
  /** 'at' for merchants ('at SAMPLE CAFE'), 'to' for people/payees ('to K PERERA'). */
  preposition?: 'at' | 'to';
  /** Name of the bank/card/cash place. */
  placeName?: string | null;
}

export function categoryChoices(pool: OptionPool, n: number): Choice[] {
  return pool.categories
    .slice(0, n)
    .map((c) => ({ label: c.name, action: { type: 'categorize', categoryId: c.id } }));
}

export function transferChoice(place: Named, direction: MovementFacts['direction']): Choice {
  return {
    label: direction === 'out' ? `Transfer to ${place.name}` : `Transfer from ${place.name}`,
    action: { type: 'transfer', toAccountId: place.id },
  };
}

export function ownPlaceChoices(
  pool: OptionPool,
  f: MovementFacts,
  excludePlaceId: string | null,
  n: number,
): Choice[] {
  return pool.ownPlaces
    .filter((p) => p.id !== excludePlaceId)
    .slice(0, n)
    .map((p) => transferChoice(p, f.direction));
}

export function personChoice(person: Named, direction: MovementFacts['direction']): Choice {
  return {
    label: direction === 'out' ? `${person.name} owes me` : `${person.name} paid me back`,
    action: { type: 'person', personId: person.id },
  };
}

export function incomeChoice(source: Named): Choice {
  return { label: source.name, action: { type: 'income', incomeAccountId: source.id } };
}

/** A name sharing a word of three or more letters with the counterparty ('Kamal Perera' ~ 'K PERERA'). */
export function nameMatches(name: string, counterparty: string | null): boolean {
  if (counterparty === null) return false;
  const tokens = new Set(
    counterparty
      .toUpperCase()
      .split(/[^\p{L}]+/u)
      .filter((t) => t.length >= 3),
  );
  return name
    .toUpperCase()
    .split(/[^\p{L}]+/u)
    .some((t) => t.length >= 3 && tokens.has(t));
}

/** Each id once, first occurrence wins (ranked lists merged best first). */
export function uniqueById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
