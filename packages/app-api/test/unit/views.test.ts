/**
 * The pure part of GET /v1/accounts (docs/ios/ARCHITECTURE.md §4.3 AccountsView): the named
 * places MCP get_balances lists, each with its system role so the app can hide the "we don't know
 * yet" ones from pickers as the web does. Synthetic places only.
 */
import { describe, expect, it } from 'vitest';
import type { AccountSummary } from '@nett/server';
import { namedPlaces } from '../../src/views.ts';

function place(
  partial: Pick<AccountSummary, 'id' | 'kind' | 'name'> & Partial<AccountSummary>,
): AccountSummary {
  return {
    currency: null,
    bankCode: null,
    numberMasked: null,
    systemRole: null,
    isSpendable: false,
    icon: null,
    archived: false,
    balances: [],
    verification: null,
    lastCountedOn: null,
    valueAsOf: null,
    ...partial,
  };
}

/** A fresh list on every call: categories, income, people and places that are none of those. */
function places(): AccountSummary[] {
  return [
    place({ id: 'c1', kind: 'expense', name: 'Groceries' }),
    place({ id: 'c2', kind: 'expense', name: 'Uncategorised', systemRole: 'uncategorised' }),
    place({ id: 'c3', kind: 'expense', name: 'Cash, untracked', systemRole: 'cash_untracked' }),
    place({ id: 'c4', kind: 'expense', name: 'Bank fees', systemRole: 'bank_fees' }),
    place({ id: 'c5', kind: 'expense', name: 'Old hobby', archived: true }),
    place({ id: 'i1', kind: 'income', name: 'Salary' }),
    place({ id: 'i2', kind: 'income', name: 'Interest', systemRole: 'interest' }),
    place({ id: 'p1', kind: 'person', name: 'Sample Person' }),
    place({ id: 'p2', kind: 'person', name: 'Gone Person', archived: true }),
    place({ id: 'b1', kind: 'bank', name: 'Sample savings' }),
    place({ id: 'k1', kind: 'cash', name: 'Cash', systemRole: 'cash_wallet' }),
    place({ id: 'x1', kind: 'clearing', name: 'Unidentified money', systemRole: 'unidentified' }),
  ];
}

describe('namedPlaces', () => {
  it('gives every category, income source and person its system role (null for the owner’s own)', () => {
    expect(namedPlaces(places())).toStrictEqual({
      categories: [
        { id: 'c1', name: 'Groceries', systemRole: null },
        { id: 'c2', name: 'Uncategorised', systemRole: 'uncategorised' },
        { id: 'c3', name: 'Cash, untracked', systemRole: 'cash_untracked' },
        { id: 'c4', name: 'Bank fees', systemRole: 'bank_fees' },
      ],
      incomeSources: [
        { id: 'i1', name: 'Salary', systemRole: null },
        { id: 'i2', name: 'Interest', systemRole: 'interest' },
      ],
      people: [{ id: 'p1', name: 'Sample Person', systemRole: null }],
    });
  });

  it('keeps the order it is given (listAccounts order, as MCP get_balances)', () => {
    const reversed = namedPlaces(places().toReversed());
    expect(reversed.categories.map((c) => c.id)).toStrictEqual(['c4', 'c3', 'c2', 'c1']);
  });

  it('drops archived places and every kind that is not a category, income source or person', () => {
    const named = namedPlaces(places());
    const ids = [...named.categories, ...named.incomeSources, ...named.people].map((p) => p.id);
    expect(ids).not.toContain('c5');
    expect(ids).not.toContain('p2');
    expect(ids.filter((id) => ['b1', 'k1', 'x1'].includes(id))).toStrictEqual([]);
  });

  it('lists nothing when there are no places', () => {
    expect(namedPlaces([])).toStrictEqual({ categories: [], incomeSources: [], people: [] });
  });
});
