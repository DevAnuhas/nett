/**
 * Progress through the review backlog (D-049 as amended in design review 2): pure, no database.
 * "Teach nett: taught of total" never goes backwards: answering a group raises taught, answering a
 * single changes nothing, new groups raise total, and only Undo lowers taught.
 */
import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, record } from 'fast-check';
import { backlogProgress } from '../../../src/engine/backlog.ts';
import type { OpenDelta } from '../../../src/engine/backlog.ts';
import type { ReviewProgress } from '../../../src/contracts.ts';

/** Instant number n (seconds into 2026). */
const at = (n: number): string => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
const raised = (key: string, n: number, count = 1): OpenDelta => ({ key, at: at(n), delta: count });
const resolved = (key: string, n: number, count = 1): OpenDelta => ({ key, at: at(n), delta: -count });

describe('backlogProgress', () => {
  it('is null without an open group', () => {
    expect([
      backlogProgress([]),
      backlogProgress([raised('A', 1)]),
      backlogProgress([raised('A', 1, 3), resolved('A', 2, 3)]),
    ]).toStrictEqual([null, null, null]);
  });

  it('counts each key that formed a group once; answering one raises taught only', () => {
    const imported = [raised('A', 1, 3), raised('B', 1, 2), raised('C', 1, 4), raised('S', 1)];
    expect([
      backlogProgress(imported),
      backlogProgress([...imported, resolved('A', 2, 3)]),
      backlogProgress([...imported, resolved('A', 2, 3), resolved('S', 3)]),
    ]).toStrictEqual([
      { taught: 0, total: 3 },
      { taught: 1, total: 3 },
      { taught: 1, total: 3 },
    ]);
  });

  it('keeps the backlog across imports while a group stays open (two imports: 1 of 4, then 2 of 4)', () => {
    const first = [raised('A', 1, 2), raised('B', 1, 2)];
    const second = [raised('C', 5, 2), raised('D', 5, 2)];
    expect([
      backlogProgress([...first, resolved('A', 3, 2), ...second]),
      backlogProgress([...first, resolved('A', 3, 2), ...second, resolved('C', 6, 2)]),
    ]).toStrictEqual([
      { taught: 1, total: 4 },
      { taught: 2, total: 4 },
    ]);
  });

  it('starts a new backlog after every group was answered', () => {
    expect(
      backlogProgress([raised('A', 1, 2), resolved('A', 2, 2), raised('B', 5, 2), raised('C', 5, 2)]),
    ).toStrictEqual({ taught: 0, total: 2 });
  });

  it('lowers taught on Undo (the group is open again) and keeps total', () => {
    const events = [raised('A', 1, 2), raised('B', 1, 2), resolved('A', 2, 2)];
    expect([backlogProgress(events), backlogProgress([...events, raised('A', 3, 2)])]).toStrictEqual([
      { taught: 1, total: 2 },
      { taught: 0, total: 2 },
    ]);
  });

  it('ignores payments raised and filed in the same instant (a rule filed them on import)', () => {
    expect(
      backlogProgress([raised('A', 1, 2), raised('B', 2, 3), resolved('B', 2, 3), raised('C', 2)]),
    ).toStrictEqual({ taught: 0, total: 1 });
  });

  it('joins groups that overlapped into one backlog, however they were imported', () => {
    // A was open from 1 to 4, B opened at 3: one backlog from 1. C opened at 6 while B stayed open.
    expect(
      backlogProgress([raised('A', 1, 2), raised('B', 3, 2), resolved('A', 4, 2), raised('C', 6, 2)]),
    ).toStrictEqual({ taught: 1, total: 3 });
  });
});

// ------------------------------------------------------------------------------------------------
// Property: a simulated ledger of a few merchants, driven by random imports, group answers, single
// answers and Undo, as the engine behaves (a saved rule files later payments of its merchant).
// ------------------------------------------------------------------------------------------------

type Op =
  | { type: 'import'; merchant: string; count: number }
  | { type: 'answer_group'; merchant: string }
  | { type: 'answer_single'; merchant: string; saveAsRule: boolean }
  | { type: 'undo'; merchant: string };

interface Merchant {
  open: number;
  rule: 'none' | 'single' | 'group';
  /** Payments the merchant's rule filed (what Undo sends back). */
  filed: number;
}

const MERCHANTS = ['A', 'B', 'C', 'D', 'E'] as const;

const op = constantFrom(...MERCHANTS).chain((merchant) =>
  constantFrom<Op['type']>('import', 'answer_group', 'answer_single', 'undo').chain((type) =>
    record({ count: integer({ min: 1, max: 3 }), saveAsRule: constantFrom(true, false) }).map(
      ({ count, saveAsRule }): Op => {
        if (type === 'import') return { type, merchant, count };
        if (type === 'answer_single') return { type, merchant, saveAsRule };
        return { type, merchant };
      },
    ),
  ),
);

/** Applies one operation at instant n; the deltas it adds (none when it does not apply). */
function apply(world: Map<string, Merchant>, o: Op, n: number): OpenDelta[] {
  const m = world.get(o.merchant) ?? { open: 0, rule: 'none', filed: 0 };
  world.set(o.merchant, m);
  if (o.type === 'import' && m.rule !== 'none') {
    // The merchant's rule files them as they are imported.
    m.filed += o.count;
    return [raised(o.merchant, n, o.count), resolved(o.merchant, n, o.count)];
  }
  if (o.type === 'import') {
    m.open += o.count;
    return [raised(o.merchant, n, o.count)];
  }
  if (o.type === 'answer_group' && m.open >= 2) {
    const deltas = [resolved(o.merchant, n, m.open)];
    Object.assign(m, { filed: m.open, open: 0, rule: 'group' });
    return deltas;
  }
  if (o.type === 'answer_single' && m.open === 1) {
    m.open = 0;
    if (o.saveAsRule) Object.assign(m, { rule: 'single', filed: 0 });
    return [resolved(o.merchant, n)];
  }
  if (o.type === 'undo' && m.rule === 'group') {
    const deltas = [raised(o.merchant, n, m.filed)];
    Object.assign(m, { open: m.open + m.filed, rule: 'none', filed: 0 });
    return deltas;
  }
  return [];
}

const same = (a: ReviewProgress, b: ReviewProgress): boolean => a.taught === b.taught && a.total === b.total;

/**
 * What may change between two readings while the backlog lasts. Undo lowers taught, or, for a group
 * taught in an earlier backlog, adds it to this one as a group again (total + 1).
 */
const ALLOWED: Record<Op['type'], (before: ReviewProgress, after: ReviewProgress) => boolean> = {
  answer_group: (b, a) => same(a, { taught: b.taught + 1, total: b.total }),
  answer_single: (b, a) => same(a, b),
  import: (b, a) => a.taught === b.taught && a.total >= b.total,
  undo: (b, a) =>
    same(a, { taught: b.taught - 1, total: b.total }) || same(a, { taught: b.taught, total: b.total + 1 }),
};

/** Replays the operations; true when every step moved progress only as allowed. */
function neverBackwards(ops: readonly Op[]): boolean {
  const world = new Map<string, Merchant>();
  const events: OpenDelta[] = [];
  let before = backlogProgress(events);
  for (const [n, o] of ops.entries()) {
    const deltas = apply(world, o, n + 1);
    if (deltas.length === 0) continue;
    events.push(...deltas);
    const after = backlogProgress(events);
    const sane = after === null || (after.taught >= 0 && after.taught < after.total);
    if (!sane || (before !== null && after !== null && !ALLOWED[o.type](before, after))) return false;
    before = after;
  }
  return true;
}

describe('progress never goes backwards (property)', () => {
  it('holds over random imports, group answers, single answers and Undo', () => {
    assert(
      property(array(op, { minLength: 1, maxLength: 40 }), (ops) => neverBackwards(ops)),
      { numRuns: 500 },
    );
  });
});
