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
  /** The spending category used most over the last 90 days (a weak best guess), when any. */
  mostUsedCategoryId?: string | null;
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

/** Money out to a person I owe: paying them back (the same person action, read the other way). */
export function repayChoice(person: Named): Choice {
  return { label: `Paid ${person.name} back`, action: { type: 'person', personId: person.id } };
}

export function incomeChoice(source: Named): Choice {
  return { label: source.name, action: { type: 'income', incomeAccountId: source.id } };
}

function nameTokens(text: string): string[] {
  return text
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^\p{L}]+/u)
    .filter((t) => t.length > 0);
}

/**
 * Whether the text names this person in full: the surname (last token) appears as a word, and every
 * given name appears as a word or as its initial, each word of the text used once. 'K SILVA' and
 * 'KAMAL SILVA' name Kamal Silva; 'R SILVA', 'SILVA MASON' and 'KAMALA SILVA' do not (D-025: a
 * wrong person corrupts two balances, so a shared surname is never enough).
 */
export function fullNameMatches(name: string, text: string | null): boolean {
  if (text === null) return false;
  const person = nameTokens(name);
  const surname = person.at(-1);
  if (surname === undefined) return false;
  const words = nameTokens(text);
  const take = (word: string): boolean => {
    const at = words.indexOf(word);
    if (at === -1) return false;
    words.splice(at, 1);
    return true;
  };
  if (!take(surname)) return false;
  // Given names spelled out first, so an initial never takes a word another given name spells out.
  const initials: string[] = [];
  for (const given of person.slice(0, -1)) {
    if (!take(given)) initials.push(given.slice(0, 1));
  }
  for (const initial of initials) {
    if (!take(initial)) return false;
  }
  return true;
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
