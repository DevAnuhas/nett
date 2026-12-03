/** Grouping the open questions (contracts-5 §A): pure, no database. */
import { describe, expect, it } from 'vitest';
import {
  findGroup,
  groupLabel,
  groupQueue,
  parseGroupKey,
  queueSlots,
} from '../../../src/engine/review-groups.ts';
import type { QueueEntry } from '../../../src/engine/review-groups.ts';

const CAFE = 'm:debit:SAMPLE CAFE';

function entry(id: string, over: Partial<QueueEntry> = {}): QueueEntry {
  return {
    id,
    kind: 'categorize',
    groupKey: CAFE,
    currency: 'LKR',
    amountMinor: 100_000,
    purchaseDate: '2026-11-10',
    createdAt: '2026-12-01T10:00:00Z',
    ...over,
  };
}

const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);

describe('groupQueue', () => {
  it('groups two or more by key, kind and currency; newest member first; totals and dates', () => {
    const { groups, singles } = groupQueue([
      entry('a', { purchaseDate: '2026-08-02', amountMinor: 50_000 }),
      entry('b', { purchaseDate: '2026-11-30', amountMinor: -70_000 }),
      entry('c', { purchaseDate: '2026-09-15', createdAt: '2026-12-01T10:00:01Z' }),
      entry('solo', { groupKey: 'm:debit:SAMPLE MART' }),
    ]);
    expect({
      groups: groups.map((g) => ({
        key: g.key,
        members: ids(g.members),
        total: g.total,
        currency: g.currency,
        first: g.firstDate,
        last: g.lastDate,
      })),
      singles: ids(singles),
    }).toStrictEqual({
      groups: [
        {
          key: CAFE,
          members: ['b', 'c', 'a'],
          total: 220_000,
          currency: 'LKR',
          first: '2026-08-02',
          last: '2026-11-30',
        },
      ],
      singles: ['solo'],
    });
  });

  it('keeps questions without a key, of other kinds or without an amount single, in their order', () => {
    const { groups, singles } = groupQueue([
      entry('x', { groupKey: null }),
      entry('y', { kind: 'never_posted' }),
      entry('z', { kind: 'never_posted' }),
      entry('w', { amountMinor: null }),
      entry('v', { currency: null }),
    ]);
    expect([groups, ids(singles)]).toStrictEqual([[], ['x', 'y', 'z', 'w', 'v']]);
  });

  it('splits a key by currency (never summing across) and by kind, each with a unique key', () => {
    const { groups } = groupQueue([
      entry('l1'),
      entry('l2'),
      entry('u1', { currency: 'USD', amountMinor: 999 }),
      entry('u2', { currency: 'USD', amountMinor: 1 }),
      entry('t1', { kind: 'transfer_or_spend' }),
      entry('t2', { kind: 'transfer_or_spend' }),
    ]);
    expect(groups.map((g) => [g.key, g.total, g.currency, g.kind])).toStrictEqual([
      [`${CAFE}#categorize#LKR`, 200_000, 'LKR', 'categorize'],
      [`${CAFE}#transfer_or_spend#LKR`, 200_000, 'LKR', 'transfer_or_spend'],
      [`${CAFE}#categorize#USD`, 1000, 'USD', 'categorize'],
    ]);
  });

  it('keeps the plain key when the other part of a key is only a single', () => {
    const { groups, singles } = groupQueue([entry('l1'), entry('l2'), entry('u1', { currency: 'USD' })]);
    expect([groups.map((g) => g.key), ids(singles)]).toStrictEqual([[CAFE], ['u1']]);
  });

  it('orders groups by total, then count, then key', () => {
    const { groups } = groupQueue([
      entry('a1', { groupKey: 'm:debit:AAA', amountMinor: 10 }),
      entry('a2', { groupKey: 'm:debit:AAA', amountMinor: 10 }),
      entry('b1', { groupKey: 'm:debit:BBB', amountMinor: 5 }),
      entry('b2', { groupKey: 'm:debit:BBB', amountMinor: 5 }),
      entry('b3', { groupKey: 'm:debit:BBB', amountMinor: 10 }),
      entry('c1', { groupKey: 'm:debit:CCC', amountMinor: 40 }),
      entry('c2', { groupKey: 'm:debit:CCC', amountMinor: 1 }),
      entry('d1', { groupKey: 'm:debit:DDD', amountMinor: 10 }),
      entry('d2', { groupKey: 'm:debit:DDD', amountMinor: 10 }),
    ]);
    // CCC has the largest total; BBB, AAA and DDD tie at 20, BBB has the most; AAA before DDD by key.
    expect(groups.map((g) => g.key)).toStrictEqual([
      'm:debit:CCC',
      'm:debit:BBB',
      'm:debit:AAA',
      'm:debit:DDD',
    ]);
  });
});

describe('group keys', () => {
  it.each([
    ['m:debit:SAMPLE CAFE', 'SAMPLE CAFE'],
    ['m:credit:FEE:SERVICE', 'FEE:SERVICE'],
    ['d:debit:6b1f0c2e-0000-4000-8000-000000000001:K PERERA', 'K PERERA'],
    ['d:debit::K PERERA', 'K PERERA'],
  ])('labels %s as %s', (key, label) => {
    expect(groupLabel(key)).toBe(label);
  });

  it('parses a plain key and a split key', () => {
    expect([
      parseGroupKey(CAFE),
      parseGroupKey(`${CAFE}#transfer_or_spend#USD`),
      parseGroupKey('x'.repeat(301)),
      parseGroupKey('nonsense'),
    ]).toStrictEqual([
      { base: CAFE, kind: null, currency: null },
      { base: CAFE, kind: 'transfer_or_spend', currency: 'USD' },
      null,
      null,
    ]);
  });
});

/** The members findGroup returns for a key (ids), or its problem. */
function find(key: string, entries: readonly QueueEntry[]): string[] | string {
  const parsed = parseGroupKey(key);
  if (parsed === null) throw new Error(`unparsable ${key}`);
  const found = findGroup(parsed, entries);
  return 'group' in found ? ids(found.group.members) : found.problem;
}

describe('findGroup (membership recomputed when a group is answered)', () => {
  it('finds the members of a plain key, newest first, ignoring a single in another currency', () => {
    expect(
      find(CAFE, [
        entry('old', { purchaseDate: '2026-08-01' }),
        entry('new', { purchaseDate: '2026-11-01' }),
        entry('usd', { currency: 'USD' }),
      ]),
    ).toStrictEqual(['new', 'old']);
  });

  it('finds a split part by kind and currency, even after the other part was answered', () => {
    const lkr = [entry('l1'), entry('l2')];
    const usd = [entry('u1', { currency: 'USD' }), entry('u2', { currency: 'USD' })];
    expect([
      find(`${CAFE}#categorize#USD`, [...lkr, ...usd]),
      find(`${CAFE}#categorize#USD`, usd),
    ]).toStrictEqual([
      ['u2', 'u1'],
      ['u2', 'u1'],
    ]);
  });

  it('refuses a plain key that has split since the queue was read', () => {
    expect(
      find(CAFE, [
        entry('l1'),
        entry('l2'),
        entry('u1', { currency: 'USD' }),
        entry('u2', { currency: 'USD' }),
      ]),
    ).toBe('split');
  });

  it('tells "no open member" (not found) from "only one left" (too few)', () => {
    expect([
      find(CAFE, []),
      find(CAFE, [entry('only')]),
      find(`${CAFE}#categorize#USD`, [entry('l1'), entry('l2')]),
      find(`${CAFE}#categorize#USD`, [entry('u1', { currency: 'USD' })]),
    ]).toStrictEqual(['none', 'too_few', 'none', 'too_few']);
  });

  it('only counts members of the key (another key is never a member)', () => {
    expect(find(CAFE, [entry('a'), entry('b', { groupKey: 'm:debit:SAMPLE MART' })])).toBe('too_few');
  });
});

describe('queueSlots (groups first, but singles are never starved)', () => {
  it.each([
    { groups: 60, singles: 5, limit: 50, shown: { groups: 45, singles: 5 } },
    { groups: 60, singles: 30, limit: 50, shown: { groups: 40, singles: 10 } },
    { groups: 3, singles: 100, limit: 50, shown: { groups: 3, singles: 47 } },
    { groups: 0, singles: 100, limit: 50, shown: { groups: 0, singles: 50 } },
    { groups: 60, singles: 0, limit: 50, shown: { groups: 50, singles: 0 } },
    { groups: 2, singles: 3, limit: 1, shown: { groups: 1, singles: 0 } },
    { groups: 2, singles: 3, limit: 2, shown: { groups: 1, singles: 1 } },
    { groups: 2, singles: 1, limit: 3, shown: { groups: 2, singles: 1 } },
  ])('$groups groups and $singles singles under limit $limit', ({ groups, singles, limit, shown }) => {
    expect(queueSlots(groups, singles, limit)).toStrictEqual(shown);
  });
});
