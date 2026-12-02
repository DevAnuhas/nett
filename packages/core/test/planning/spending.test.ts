import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, record } from 'fast-check';
import { aggregateSpending, capUsedBps } from '../../src/planning/index.ts';
import type { SpendingLine } from '../../src/planning/index.ts';

const line = (transactionId: string, key: string, amountMinor: number, label = key): SpendingLine => ({
  transactionId,
  key,
  label,
  amountMinor,
});

describe('capUsedBps', () => {
  it('is the share of the cap used, rounded down', () => {
    expect(capUsedBps(2_500_000, 10_000_000)).toBe(2500);
    expect(capUsedBps(1, 3)).toBe(3333);
    expect(capUsedBps(15_000_000, 10_000_000)).toBe(15_000);
  });
  it('reaches 10000 exactly when the cap is reached', () => {
    expect(capUsedBps(9_999_999, 10_000_000)).toBe(9999);
    expect(capUsedBps(10_000_000, 10_000_000)).toBe(10_000);
  });
  it('is zero when refunds outweigh spending', () => {
    expect(capUsedBps(-500, 10_000)).toBe(0);
  });
  it('is ≥ 10000 exactly when spending reaches the cap', () => {
    assert(
      property(
        integer({ min: 0, max: 1e12 }),
        integer({ min: 1, max: 1e12 }),
        (total, cap) => capUsedBps(total, cap) >= 10_000 === total >= cap,
      ),
    );
  });
});

describe('aggregateSpending', () => {
  it('groups, totals, counts distinct transactions and attaches caps', () => {
    const report = aggregateSpending(
      [
        line('t1', 'groceries', 300_000, 'Groceries'),
        line('t2', 'groceries', 200_000, 'Groceries'),
        line('t3', 'eating', 85_000, 'Eating out'),
        line('t4', 'eating', -10_000, 'Eating out'), // refund
        line('t5', 'fees', 2500, 'Bank fees'),
        line('t5', 'fees', 500, 'Bank fees'), // two fee lines on one transaction
      ],
      { caps: new Map([['groceries', 1_000_000]]), order: 'total' },
    );
    expect(report).toStrictEqual({
      totalMinor: 578_000,
      groups: [
        {
          key: 'groceries',
          label: 'Groceries',
          totalMinor: 500_000,
          count: 2,
          capMinor: 1_000_000,
          capUsedBps: 5000,
        },
        {
          key: 'eating',
          label: 'Eating out',
          totalMinor: 75_000,
          count: 2,
          capMinor: null,
          capUsedBps: null,
        },
        { key: 'fees', label: 'Bank fees', totalMinor: 3000, count: 1, capMinor: null, capUsedBps: null },
      ],
    });
  });

  it('orders by key (chronological for days) when asked', () => {
    const report = aggregateSpending(
      [line('a', '2026-12-02', 100), line('b', '2026-11-30', 900), line('c', '2026-12-01', 500)],
      { caps: new Map(), order: 'key' },
    );
    expect(report.groups.map((g) => g.key)).toStrictEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
  });

  it('breaks total ties by label so output is deterministic', () => {
    const report = aggregateSpending([line('a', 'z', 100, 'Zoo'), line('b', 'y', 100, 'Apples')], {
      caps: new Map(),
      order: 'total',
    });
    expect(report.groups.map((g) => g.label)).toStrictEqual(['Apples', 'Zoo']);
  });

  it('shows a capped category with no spending as nothing (caps only decorate groups)', () => {
    expect(aggregateSpending([], { caps: new Map([['x', 100]]), order: 'total' })).toStrictEqual({
      totalMinor: 0,
      groups: [],
    });
  });

  it('group totals always add up to the report total', () => {
    const lines = array(
      record({
        transactionId: constantFrom('t1', 't2', 't3', 't4'),
        key: constantFrom('a', 'b', 'c'),
        label: constantFrom('A'),
        amountMinor: integer({ min: -1_000_000, max: 1_000_000 }),
      }),
      { maxLength: 40 },
    );
    assert(
      property(lines, (ls) => {
        const r = aggregateSpending(ls, { caps: new Map(), order: 'total' });
        return r.groups.reduce((s, g) => s + g.totalMinor, 0) === r.totalMinor;
      }),
    );
  });
});
