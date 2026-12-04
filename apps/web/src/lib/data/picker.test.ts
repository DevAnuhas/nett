import { describe, expect, it } from 'vitest';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { activeProjects, toPickerData } from './picker.ts';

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

const PLACES: AccountSummary[] = [
  place({ id: 'c2', kind: 'expense', name: 'groceries' }),
  place({ id: 'c1', kind: 'expense', name: 'Eating out' }),
  place({ id: 'c3', kind: 'expense', name: 'Uncategorised', systemRole: 'uncategorised' }),
  place({ id: 'c4', kind: 'expense', name: 'Bank fees', systemRole: 'bank_fees' }),
  place({ id: 'c5', kind: 'expense', name: 'Old hobby', archived: true }),
  place({ id: 'i1', kind: 'income', name: 'Salary' }),
  place({ id: 'p1', kind: 'person', name: 'Kamal' }),
  place({ id: 'b1', kind: 'bank', name: 'Sampath Savings', currency: 'LKR' }),
  place({ id: 'k1', kind: 'cash', name: 'Cash', systemRole: 'cash_wallet', currency: 'LKR' }),
  place({ id: 'x1', kind: 'clearing', name: 'In transit', systemRole: 'in_transit' }),
  place({ id: 'x2', kind: 'clearing', name: 'Unidentified', systemRole: 'unidentified' }),
  place({ id: 'e1', kind: 'equity', name: 'Opening balances', systemRole: 'opening_balances' }),
];

describe('toPickerData', () => {
  const data = toPickerData(PLACES);

  it('lists categories by name, case-insensitively', () => {
    expect(data.categories.map((c) => c.name)).toStrictEqual(['Bank fees', 'Eating out', 'groceries']);
  });

  it('never offers "we do not know yet" places as answers', () => {
    const ids = [...data.categories, ...data.accounts].map((p) => p.id);
    expect(ids).not.toContain('c3');
    expect(ids).not.toContain('x2');
  });

  it('drops archived places', () => {
    expect(data.categories.map((c) => c.id)).not.toContain('c5');
  });

  it('offers only money places as transfer targets', () => {
    expect(data.accounts.map((a) => a.id)).toStrictEqual(['k1', 'b1']);
    expect(data.accounts[0]?.systemRole).toBe('cash_wallet');
  });

  it('says what kind of place each money place is and its currency', () => {
    expect(data.accounts).toStrictEqual([
      { id: 'k1', name: 'Cash', systemRole: 'cash_wallet', kind: 'cash', currency: 'LKR' },
      { id: 'b1', name: 'Sampath Savings', kind: 'bank', currency: 'LKR' },
    ]);
  });

  it('separates people and income sources', () => {
    expect(data.people).toStrictEqual([{ id: 'p1', name: 'Kamal' }]);
    expect(data.incomeSources).toStrictEqual([{ id: 'i1', name: 'Salary' }]);
  });
});

describe('activeProjects', () => {
  it('offers only active projects, in the plan’s order', () => {
    const spent = { minor: 0, currency: 'LKR' };
    const projects = [
      { id: 'p1', name: 'Roof', status: 'active', budget: null, spent },
      { id: 'p2', name: 'Old trip', status: 'done', budget: null, spent },
      { id: 'p3', name: 'Archived', status: 'archived', budget: null, spent },
      { id: 'p4', name: 'Wedding', status: 'active', budget: null, spent },
    ];
    expect(activeProjects(projects)).toStrictEqual([
      { id: 'p1', name: 'Roof' },
      { id: 'p4', name: 'Wedding' },
    ]);
  });
});
