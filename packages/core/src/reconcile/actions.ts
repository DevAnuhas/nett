/**
 * Turning classifications into ledger drafts and question choices, and finding who/what a
 * description names (own places, people, income sources). Shared by the import and SMS planners.
 */
import { movement } from '../ledger/drafts.ts';
import type { Counter, DraftMeta, MoneyLeg } from '../ledger/drafts.ts';
import type { Choice, OptionPool } from '../questions/index.ts';
import type { ClassifyingAction } from '../rules/classify.ts';
import { textKey } from '../rules/text.ts';
import type { Currency, Minor, PlaceRef, TxnDraft, TxnKind } from '../types.ts';
import type { IncomeProfileRef, OwnPlaceRef, PersonRef } from './types.ts';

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
 * The single other own place a description names: an account number alias (>= 6 digits) appearing
 * in the description's digits, or a payee_pattern alias as whole words. Null when none or several.
 */
export function ownPlaceNamedIn(
  description: string,
  places: readonly OwnPlaceRef[],
  excludeId: string | null,
): OwnPlaceRef | null {
  const key = textKey(description);
  const digits = description.replaceAll(/\D+/gu, ' ');
  const hits = places.filter(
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
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** The single person whose payee_pattern alias appears in the description (whole words). */
export function personNamedIn(description: string, people: readonly PersonRef[]): PersonRef | null {
  const key = textKey(description);
  const hits = people.filter((p) => p.payeePatterns.some((pat) => containsTokens(key, textKey(pat))));
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** Income tolerance around the expected amount (planning uses the same ±15 %). */
export const INCOME_TOLERANCE_PERCENT = 15;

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
  const byPayer = profiles.filter(
    (p) => p.payerPattern !== null && containsTokens(key, textKey(p.payerPattern)),
  );
  if (byPayer.length === 1) return byPayer[0] ?? null;
  const byAmount = profiles
    .filter(
      (p) =>
        p.expectedMinor !== null &&
        p.expectedMinor > 0 &&
        Math.abs(amount - p.expectedMinor) * 100 <= INCOME_TOLERANCE_PERCENT * p.expectedMinor,
    )
    .toSorted(
      (a, b) => Math.abs(amount - (a.expectedMinor ?? 0)) - Math.abs(amount - (b.expectedMinor ?? 0)),
    );
  return byAmount[0] ?? null;
}
