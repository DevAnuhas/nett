import { describe, expect, it } from 'vitest';
import type { RuleView } from '@nett/server/contracts.ts';
import { ruleSections } from './sections';

function rule(id: string, over: Partial<RuleView>): RuleView {
  return {
    id,
    summary: `Rule ${id}`,
    accountId: null,
    matchField: 'merchant',
    matchOp: 'equals',
    pattern: 'SAMPLE SHOP',
    direction: 'debit',
    action: { type: 'categorize', categoryId: '0b3f1c2e-0005-4000-8000-0000000000e1' },
    hitCount: 0,
    lastHitAt: null,
    active: true,
    createdVia: 'answer',
    createdAt: '2026-11-01T10:00:00.000Z',
    undoneAt: null,
    ...over,
  };
}

const ids = (rules: RuleView[]) => rules.map((r) => r.id);

describe('ruleSections', () => {
  it('lists active rules newest first', () => {
    const { active, undone } = ruleSections([
      rule('old', { createdAt: '2026-08-04T10:00:00.000Z' }),
      rule('new', { createdAt: '2026-11-30T10:00:00.000Z' }),
      rule('mid', { createdAt: '2026-10-01T10:00:00.000Z' }),
    ]);
    expect([ids(active), ids(undone)]).toStrictEqual([['new', 'mid', 'old'], []]);
  });

  it('keeps undone rules apart, most recently undone first, whatever their age', () => {
    const { active, undone } = ruleSections([
      rule('live', {}),
      rule('undone-early', {
        active: false,
        createdAt: '2026-11-20T10:00:00.000Z',
        undoneAt: '2026-11-21T10:00:00.000Z',
      }),
      rule('undone-late', {
        active: false,
        createdAt: '2026-08-01T10:00:00.000Z',
        undoneAt: '2026-12-01T10:00:00.000Z',
      }),
    ]);
    expect([ids(active), ids(undone)]).toStrictEqual([['live'], ['undone-late', 'undone-early']]);
  });

  it('falls back to when it was made for an undone rule with no undone date', () => {
    const { undone } = ruleSections([
      rule('dated', { active: false, undoneAt: '2026-11-10T10:00:00.000Z' }),
      rule('undated', { active: false, createdAt: '2026-11-15T10:00:00.000Z' }),
    ]);
    expect(ids(undone)).toStrictEqual(['undated', 'dated']);
  });

  it('has nothing in either list when there are no rules', () => {
    expect(ruleSections([])).toStrictEqual({ active: [], undone: [] });
  });
});
