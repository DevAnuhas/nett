/**
 * Turning classifications into ledger drafts and question choices, and finding who/what a
 * description names (own places, people, income sources). Shared by the import and SMS planners.
 */
import { movement } from '../ledger/drafts.ts';
import type { Counter, DraftMeta, MoneyLeg } from '../ledger/drafts.ts';
import { keywordCategory } from '../questions/index.ts';
import type { Choice, MoneyInSignals, OptionPool } from '../questions/index.ts';
import type { ClassifyingAction } from '../rules/classify.ts';
import { daysBetween } from '../ledger/dates.ts';
import { actionKey } from '../rules/match.ts';
import { textKey } from '../rules/text.ts';
import type { Currency, Minor, PlaceRef, RuleAction, TxnDraft, TxnKind } from '../types.ts';
import type { IncomeProfileRef, OwnPlaceRef, PersonRef, PlanContext } from './types.ts';

export const byId = (accountId: string): PlaceRef => ({ by: 'id', accountId });

export type Direction = 'debit' | 'credit';

/** The non-money side an action points at. */
export function counterFor(action: ClassifyingAction): Counter {
  switch (action.type) {
    case 'categorize': {
      return { kind: 'place', place: byId(action.categoryId) };
    }
    case 'person': {
      return { kind: 'place', place: byId(action.personId) };
    }
    case 'split': {
      return {
        kind: 'split',
        category: byId(action.categoryId),
        myWeight: action.myWeight,
        shares: action.shares.map((s) => ({ place: byId(s.personId), weight: s.weight })),
      };
    }
    case 'transfer': {
      return { kind: 'place', place: byId(action.toAccountId) };
    }
    case 'income': {
      return { kind: 'place', place: byId(action.incomeAccountId) };
    }
    default: {
      throw new TypeError('unknown action');
    }
  }
}

/** Transaction kind for a classifying action and the money direction. */
export function kindFor(action: ClassifyingAction, direction: Direction): TxnKind {
  switch (action.type) {
    case 'categorize': {
      return direction === 'debit' ? 'purchase' : 'refund';
    }
    case 'split': {
      return direction === 'debit' ? 'shared_bill' : 'refund';
    }
    case 'person': {
      return 'settlement';
    }
    case 'transfer': {
      return 'transfer';
    }
    case 'income': {
      return 'income';
    }
    default: {
      return 'other';
    }
  }
}

/** A draft for `signedAmount` on the leg with the action's counter side. */
export function classifiedDraft(input: {
  meta: DraftMeta;
  leg: MoneyLeg;
  signedAmount: Minor;
  currency: Currency;
  action: ClassifyingAction;
}): TxnDraft {
  const direction: Direction = input.signedAmount < 0 ? 'debit' : 'credit';
  return movement({
    meta: input.meta,
    kind: kindFor(input.action, direction),
    leg: input.leg,
    signedAmount: input.signedAmount,
    currency: input.currency,
    counter: counterFor(input.action),
  });
}

function nameIn(list: readonly { id: string; name: string }[], id: string): string | null {
  return list.find((x) => x.id === id)?.name ?? null;
}

/** A labelled question choice for an action (null when the pool does not know the target). */
export function choiceFor(action: ClassifyingAction, pool: OptionPool, direction: Direction): Choice | null {
  switch (action.type) {
    case 'categorize': {
      const name = nameIn(pool.categories, action.categoryId);
      return name === null ? null : { label: name, action };
    }
    case 'person': {
      const name = nameIn(pool.people, action.personId);
      if (name === null) return null;
      return { label: direction === 'debit' ? `${name} owes me` : `${name} paid me back`, action };
    }
    case 'split': {
      const name = nameIn(pool.categories, action.categoryId);
      return name === null ? null : { label: `${name}, split`, action };
    }
    case 'transfer': {
      const name = nameIn(pool.ownPlaces, action.toAccountId);
      if (name === null) return null;
      return { label: direction === 'debit' ? `Transfer to ${name}` : `Transfer from ${name}`, action };
    }
    case 'income': {
      const name = nameIn(pool.incomeSources, action.incomeAccountId);
      return name === null ? null : { label: name, action };
    }
    default: {
      return null;
    }
  }
}

function containsTokens(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

const MIN_ACCOUNT_DIGITS = 6;

/**
 * Every other own place a description names: an account number alias (>= 6 digits) appearing in
 * the description's digits, or a payee_pattern alias as whole words.
 */
export function ownPlacesNamedIn(
  description: string,
  places: readonly OwnPlaceRef[],
  excludeId: string | null,
): OwnPlaceRef[] {
  const key = textKey(description);
  const digits = description.replaceAll(/\D+/gu, ' ');
  return places.filter(
    (p) =>
      p.id !== excludeId &&
      p.aliases.some((a) => {
        if (a.kind === 'account_number') {
          const number = a.value.replaceAll(/\D/gu, '');
          return number.length >= MIN_ACCOUNT_DIGITS && ` ${digits} `.includes(number);
        }
        return a.kind === 'payee_pattern' && containsTokens(key, textKey(a.value));
      }),
  );
}

/** The single other own place a description names (see ownPlacesNamedIn). Null when none or several. */
export function ownPlaceNamedIn(
  description: string,
  places: readonly OwnPlaceRef[],
  excludeId: string | null,
): OwnPlaceRef | null {
  const hits = ownPlacesNamedIn(description, places, excludeId);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** Every person whose payee_pattern alias appears in the description (whole words). */
export function peopleNamedIn(description: string, people: readonly PersonRef[]): PersonRef[] {
  const key = textKey(description);
  return people.filter((p) => p.payeePatterns.some((pat) => containsTokens(key, textKey(pat))));
}

/** The single person whose payee_pattern alias appears in the description. Null when none or several. */
export function personNamedIn(description: string, people: readonly PersonRef[]): PersonRef | null {
  const hits = peopleNamedIn(description, people);
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** Income tolerance around the expected amount (planning uses the same ±15 %). */
export const INCOME_TOLERANCE_PERCENT = 15;
/** "Near the expected day": within this many days of the nearest expected payday. */
export const INCOME_DAY_WINDOW_DAYS = 5;

function payerNamedIn(key: string, profile: IncomeProfileRef): boolean {
  return profile.payerPattern !== null && containsTokens(key, textKey(profile.payerPattern));
}

function nearExpectedAmount(amount: Minor, profile: IncomeProfileRef): boolean {
  const expected = profile.expectedMinor;
  return (
    expected !== null &&
    expected > 0 &&
    Math.abs(amount - expected) * 100 <= INCOME_TOLERANCE_PERCENT * expected
  );
}

function byClosestAmount(amount: Minor): (a: IncomeProfileRef, b: IncomeProfileRef) => number {
  return (a, b) => Math.abs(amount - (a.expectedMinor ?? 0)) - Math.abs(amount - (b.expectedMinor ?? 0));
}

/**
 * Income source for a credit: the payer pattern in the description wins; otherwise the single
 * profile whose expected amount is within ±15 % (closest wins on ties of several).
 */
export function incomeFor(
  description: string,
  amount: Minor,
  profiles: readonly IncomeProfileRef[],
): IncomeProfileRef | null {
  const key = textKey(description);
  const byPayer = profiles.filter((p) => payerNamedIn(key, p));
  if (byPayer.length === 1) return byPayer[0] ?? null;
  return profiles.filter((p) => nearExpectedAmount(amount, p)).toSorted(byClosestAmount(amount))[0] ?? null;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Days from `date` to the nearest expected payday: `expectedDay` of the previous, same or next
 * month, clamped to short months (31 → 28 Feb).
 */
export function daysFromPayday(date: string, expectedDay: number): number {
  const month0 = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  return Math.min(
    ...[month0 - 1, month0, month0 + 1].map((index) => {
      const year = Math.floor(index / 12);
      const month = index - year * 12 + 1;
      const day = Math.min(expectedDay, daysInMonth(year, month));
      const payday = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return Math.abs(daysBetween(date, payday));
    }),
  );
}

/**
 * Income profiles a credit looks like, best first: payer pattern in the description, then expected
 * amount within ±15 % on a day within ±5 days of the expected day (any day when none is set).
 */
export function incomeProfilesMatching(
  credit: { description: string; amount: Minor; date: string },
  profiles: readonly IncomeProfileRef[],
): IncomeProfileRef[] {
  const key = textKey(credit.description);
  const byPayer = profiles.filter((p) => payerNamedIn(key, p));
  const byAmount = profiles
    .filter(
      (p) =>
        nearExpectedAmount(credit.amount, p) &&
        (p.expectedDay === null || daysFromPayday(credit.date, p.expectedDay) <= INCOME_DAY_WINDOW_DAYS),
    )
    .toSorted(byClosestAmount(credit.amount));
  return [...new Set([...byPayer, ...byAmount])];
}

/**
 * What an unidentified credit's description says that the planner could not act on by itself: own
 * places and people it names by alias (several of them), income profiles it looks like. The
 * money-in question ranks its best guess from these (questions/money-in.ts).
 */
export function moneyInSignals(
  ctx: Pick<PlanContext, 'ownPlaces' | 'people' | 'incomeProfiles'>,
  credit: { description: string; amount: Minor; date: string; placeId: string | null },
): MoneyInSignals {
  return {
    ownPlaces: ownPlacesNamedIn(credit.description, ctx.ownPlaces, credit.placeId),
    people: peopleNamedIn(credit.description, ctx.people),
    incomeSources: incomeProfilesMatching(credit, ctx.incomeProfiles).map((p) => ({
      id: p.accountId,
      name: p.name,
    })),
  };
}

/**
 * The best guess for a spending question when nothing filed the transaction (§6.1), with a hint
 * that says why, so a weak guess reads as weak:
 *   1. merchant history: what the last visits were ("Like your last 2 visits");
 *   2. a common merchant word (questions/category-keywords.ts: "Looks like a café or restaurant");
 *   3. the category used most over the last 90 days ("Your most used category");
 *   4. otherwise none: the question lists categories in their default order.
 */
function fromHistory(history: readonly RuleAction[], pool: OptionPool, direction: Direction): Choice | null {
  const recent = history.filter((a): a is ClassifyingAction => a.type !== 'tag');
  const [last] = recent;
  if (last === undefined) return null;
  const choice = choiceFor(last, pool, direction);
  if (choice === null) return null;
  const key = actionKey(last);
  const run = recent.findIndex((a) => actionKey(a) !== key);
  const visits = run === -1 ? recent.length : run;
  return { ...choice, hint: visits === 1 ? 'Like your last visit' : `Like your last ${visits} visits` };
}

function categoryNamed(pool: OptionPool, name: string): Choice | null {
  const wanted = name.toLowerCase();
  const category = pool.categories.find((c) => c.name.toLowerCase() === wanted);
  return category ? { label: category.name, action: { type: 'categorize', categoryId: category.id } } : null;
}

function mostUsed(pool: OptionPool): Choice | null {
  const category = pool.categories.find((c) => c.id === pool.mostUsedCategoryId);
  return category
    ? {
        label: category.name,
        action: { type: 'categorize', categoryId: category.id },
        hint: 'Your most used category',
      }
    : null;
}

export function categoryGuess(input: {
  /** The merchant, or the payee name of a transfer-like movement. */
  merchant: string | null;
  /** The merchant's last classified transactions, most recent first. */
  history: readonly RuleAction[] | undefined;
  pool: OptionPool;
  direction: Direction;
}): Choice | null {
  const { pool } = input;
  const remembered = input.history ? fromHistory(input.history, pool, input.direction) : null;
  if (remembered) return remembered;
  const keyword = keywordCategory(input.merchant);
  const looksLike = keyword ? categoryNamed(pool, keyword.category) : null;
  if (keyword && looksLike) return { ...looksLike, hint: keyword.hint };
  return mostUsed(pool);
}
