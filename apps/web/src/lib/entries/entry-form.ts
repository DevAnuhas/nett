/**
 * The Add form, Spend or Money in, as the iPhone app has it (parity, D-072): which places each
 * offers, what is still missing, the button's words and the exact input sent. Pure; never floats.
 */
import { formatMoney } from '@nett/core/money.ts';
import type { AccountKind, Money } from '@nett/core/types.ts';
import type { AddTransactionInput } from '@nett/server/contracts.ts';
import type { MoneyPlaceOption, PlaceOption } from '@/lib/data/types';
import { parseFastAdd } from './fast-add';
import type { FastAdd } from './fast-add';

export type EntryDirection = 'out' | 'in';

/** What the server keeps of a description (entries.addTransaction). */
const DESCRIPTION_MAX = 200;
/** What an entry with no words is saved as (the web's "Payment", the app's "Money in"). */
const EMPTY_DESCRIPTION: Readonly<Record<EntryDirection, string>> = { out: 'Payment', in: 'Money in' };
/** The currency an amount is read in before any place gives one. */
const FALLBACK_CURRENCY = 'LKR';

/**
 * Where money can come from or go: a spend from cash, a bank, a card or a wallet; money in into a
 * bank, cash or a wallet. Never an investment: the server takes no entry on one.
 */
const PLACE_KINDS: Readonly<Record<EntryDirection, ReadonlySet<AccountKind>>> = {
  out: new Set(['cash', 'bank', 'credit_card', 'wallet']),
  in: new Set(['bank', 'cash', 'wallet']),
};

export function entryPlaces(
  direction: EntryDirection,
  accounts: readonly MoneyPlaceOption[],
): MoneyPlaceOption[] {
  return accounts.filter((a) => PLACE_KINDS[direction].has(a.kind) && a.currency !== null);
}

/** A spend starts on the cash wallet; money in has no default and must be picked. */
export function defaultPlaceId(
  direction: EntryDirection,
  places: readonly MoneyPlaceOption[],
): string | null {
  if (direction === 'in') return null;
  return places.find((p) => p.systemRole === 'cash_wallet')?.id ?? null;
}

/** What the person has chosen so far. Null ids mean the default: the cash wallet, "Ask me later", no one, none. */
export interface EntryChoices {
  direction: EntryDirection;
  /** "850 lunch": the amount and what it was for. */
  text: string;
  placeId: string | null;
  categoryId: string | null;
  incomeId: string | null;
  /**
   * The day picked (YYYY-MM-DD, owner's zone), or null for today: then no date is sent and the
   * server's today decides (D-071), even if the sheet stayed open past midnight.
   */
  date: string | null;
  personId: string | null;
  /** Spend with a person: each pays half, instead of them owing all of it. */
  splitHalf: boolean;
  projectId: string | null;
}

export interface EntryContext {
  accounts: readonly MoneyPlaceOption[];
  people: readonly PlaceOption[];
  /** Today in the owner's time zone: the latest day an entry can be on. */
  today: string;
}

export interface EntryView {
  places: MoneyPlaceOption[];
  place: MoneyPlaceOption | null;
  currency: string;
  parsed: FastAdd;
  /** A spend not owed in full by a person asks its category (your share, when split). */
  asksCategory: boolean;
  categoryLabel: 'Category' | 'Your share';
  /** Money in not from a person asks where it came from. */
  asksIncome: boolean;
  /** What the person choice means, in words; null without one. */
  personLine: string | null;
  /** Why it cannot be added yet, once an amount is typed; null when it can (or nothing is typed). */
  problem: string | null;
  /** The one primary button: "Add Rs 850.00 spend". */
  label: string;
  /** What is sent; null until it can be added. */
  input: AddTransactionInput | null;
}

function personLine(choices: EntryChoices, person: PlaceOption | null): string | null {
  if (person === null) return null;
  if (choices.direction === 'in') return `${person.name} paid you back.`;
  return choices.splitHalf ? `You and ${person.name} each pay half.` : `${person.name} owes you all of it.`;
}

interface ProblemParts {
  place: MoneyPlaceOption | null;
  description: string;
  /** Each pays half, but your share has no category yet. */
  splitNeedsCategory: boolean;
  today: string;
}

/** The first thing stopping the entry, in the iPhone app's words; null when nothing does. */
function problemOf(choices: EntryChoices, parts: ProblemParts): string | null {
  if (parts.place === null) {
    return choices.direction === 'in' ? 'Pick where the money went in.' : 'Pick where the money came from.';
  }
  if (parts.splitNeedsCategory) return 'Pick a category for your share.';
  if (parts.description.length > DESCRIPTION_MAX) {
    return `Keep the description under ${DESCRIPTION_MAX} characters.`;
  }
  if (choices.date !== null && choices.date > parts.today) return "The date can't be in the future.";
  return null;
}

/** The classification part of the input: one of split, person, category or income source, or none (ask later). */
function classification(
  choices: EntryChoices,
  person: PlaceOption | null,
): Pick<AddTransactionInput, 'split' | 'personId' | 'categoryId' | 'incomeAccountId'> {
  if (person !== null && choices.direction === 'out' && choices.splitHalf && choices.categoryId !== null) {
    return {
      split: { categoryId: choices.categoryId, myWeight: 1, shares: [{ personId: person.id, weight: 1 }] },
    };
  }
  if (person !== null) return { personId: person.id };
  if (choices.direction === 'out') {
    return choices.categoryId === null ? {} : { categoryId: choices.categoryId };
  }
  return choices.incomeId === null ? {} : { incomeAccountId: choices.incomeId };
}

/** The place the entry moves money through (the chosen one, else the default) and so its currency. */
function placeOf(
  choices: EntryChoices,
  accounts: readonly MoneyPlaceOption[],
): Pick<EntryView, 'places' | 'place' | 'currency'> {
  const places = entryPlaces(choices.direction, accounts);
  const chosen = places.find((p) => p.id === choices.placeId);
  const place = chosen ?? places.find((p) => p.id === defaultPlaceId(choices.direction, places)) ?? null;
  const wallet = accounts.find((a) => a.systemRole === 'cash_wallet');
  return { places, place, currency: place?.currency ?? wallet?.currency ?? FALLBACK_CURRENCY };
}

export function entryView(choices: EntryChoices, context: EntryContext): EntryView {
  const { places, place, currency } = placeOf(choices, context.accounts);
  const parsed = parseFastAdd(choices.text, currency);
  const person = context.people.find((p) => p.id === choices.personId) ?? null;
  const split = person !== null && choices.direction === 'out' && choices.splitHalf;
  const noun = choices.direction === 'out' ? 'spend' : 'money in';
  const base = {
    places,
    place,
    currency,
    parsed,
    asksCategory: choices.direction === 'out' && (person === null || split),
    categoryLabel: split ? ('Your share' as const) : ('Category' as const),
    asksIncome: choices.direction === 'in' && person === null,
    personLine: personLine(choices, person),
  };
  if (parsed.minor === null) return { ...base, problem: null, label: `Add ${noun}`, input: null };
  const amount: Money = { minor: parsed.minor, currency };
  const label = `Add ${formatMoney(amount)} ${noun}`;
  const description = parsed.description === '' ? EMPTY_DESCRIPTION[choices.direction] : parsed.description;
  const problem = problemOf(choices, {
    place,
    description,
    splitNeedsCategory: split && choices.categoryId === null,
    today: context.today,
  });
  if (problem !== null || place === null) return { ...base, problem, label, input: null };
  const input: AddTransactionInput = {
    amount,
    direction: choices.direction,
    description,
    ...(choices.date === null ? {} : { date: choices.date }),
    accountId: place.id,
    ...classification(choices, person),
    ...(choices.projectId === null ? {} : { projectId: choices.projectId }),
  };
  return { ...base, problem: null, label, input };
}

/** The toast after adding: "Added Rs 850.00, lunch", or just the amount when nothing was typed. */
export function addedMessage(amount: Money, typed: string): string {
  const words = typed.trim();
  return words === '' ? `Added ${formatMoney(amount)}` : `Added ${formatMoney(amount)}, ${words}`;
}
