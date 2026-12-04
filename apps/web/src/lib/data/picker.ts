/** Builds the "something else" picker lists from the user's places. Pure. */
import type { AccountKind, SystemRole } from '@nett/core/types.ts';
import type { AccountSummary, PlanView } from '@nett/server/contracts.ts';
import type { MoneyPlaceOption, PickerData, PlaceOption } from './types';

/** Places whose purpose is "we don't know yet": filing a question under them answers nothing. */
const NOT_AN_ANSWER: ReadonlySet<SystemRole> = new Set(['uncategorised', 'unidentified', 'cash_untracked']);
const MONEY_KINDS: ReadonlySet<AccountKind> = new Set([
  'bank',
  'credit_card',
  'cash',
  'wallet',
  'investment',
]);

function option(a: AccountSummary): PlaceOption {
  return a.systemRole === null
    ? { id: a.id, name: a.name }
    : { id: a.id, name: a.name, systemRole: a.systemRole };
}

function moneyOption(a: AccountSummary): MoneyPlaceOption {
  return { ...option(a), kind: a.kind, currency: a.currency };
}

function byName(a: PlaceOption, b: PlaceOption): number {
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
}

export function toPickerData(places: readonly AccountSummary[]): PickerData {
  const usable = places.filter(
    (p) => !p.archived && (p.systemRole === null || !NOT_AN_ANSWER.has(p.systemRole)),
  );
  const of = (predicate: (p: AccountSummary) => boolean): PlaceOption[] =>
    usable
      .filter((p) => predicate(p))
      .map((p) => option(p))
      .toSorted((a, b) => byName(a, b));
  return {
    categories: of((p) => p.kind === 'expense'),
    incomeSources: of((p) => p.kind === 'income'),
    people: of((p) => p.kind === 'person'),
    accounts: usable
      .filter((p) => MONEY_KINDS.has(p.kind))
      .map((p) => moneyOption(p))
      .toSorted((a, b) => byName(a, b)),
  };
}

export const PICKER_KINDS: AccountKind[] = [
  'expense',
  'income',
  'person',
  'bank',
  'credit_card',
  'cash',
  'wallet',
  'investment',
];

/** Projects an entry can be tagged with: the active ones (not done or archived), as the iPhone app offers. */
export function activeProjects(projects: PlanView['projects']): PlaceOption[] {
  return projects.filter((p) => p.status === 'active').map((p) => ({ id: p.id, name: p.name }));
}
