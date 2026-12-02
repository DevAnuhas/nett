import { describe, expect, it } from 'vitest';
import type { LineView, TransactionListItem } from '@nett/server/contracts.ts';
import { groupByDay } from './group.ts';
import { balanceLabel, lineBalance } from './lines.ts';

function item(id: string, purchaseDate: string): TransactionListItem {
  return {
    id,
    kind: 'purchase',
    state: 'confirmed',
    source: 'statement',
    purchaseDate,
    postedDate: null,
    occurredAt: null,
    description: id,
    merchant: null,
    account: null,
    amount: { minor: -100, currency: 'LKR' },
    counterpartLabel: 'Groceries',
    projectId: null,
    confidence: 100,
    hasOpenQuestion: false,
    original: null,
  };
}

function line(minor: number, currency = 'LKR'): LineView {
  return {
    id: String(minor),
    accountId: 'a',
    accountName: 'A',
    accountKind: 'bank',
    amount: { minor, currency },
    memo: null,
    clearState: null,
    clearedOn: null,
  };
}

describe('groupByDay', () => {
  it('groups by purchase date, newest day first, keeping order within a day', () => {
    const groups = groupByDay([item('a', '2026-11-30'), item('b', '2026-12-01'), item('c', '2026-11-30')]);
    expect(groups.map((g) => [g.date, g.items.map((i) => i.id)])).toStrictEqual([
      ['2026-12-01', ['b']],
      ['2026-11-30', ['a', 'c']],
    ]);
  });

  it('handles nothing', () => {
    expect(groupByDay([])).toStrictEqual([]);
  });
});

describe('lineBalance', () => {
  it('confirms a balanced transaction', () => {
    const b = lineBalance([line(-678_025), line(678_025)]);
    expect(b.balanced).toBe(true);
    expect(balanceLabel(b)).toBe('Balanced to the cent');
  });

  it('checks each currency on its own', () => {
    const b = lineBalance([line(-121_100), line(121_100), line(-350, 'USD'), line(350, 'USD')]);
    expect(balanceLabel(b)).toBe('Balanced in every currency');
  });

  it('says exactly how far off an unbalanced set is', () => {
    expect(balanceLabel(lineBalance([line(-2500), line(0)]))).toBe('Off by −Rs 25.00');
  });
});
