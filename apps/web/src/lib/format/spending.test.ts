import { describe, expect, it } from 'vitest';
import type { SpendingReport } from '@nett/server/contracts.ts';
import { spendingSummary } from './spending.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function report(groups: SpendingReport['groups']): SpendingReport {
  return { from: '2026-11-25', to: '2026-12-02', currency: 'LKR', total: LKR(0), groups };
}

describe('spendingSummary', () => {
  const r = report([
    { key: 'a', label: 'Transport', total: LKR(624_000), count: 14, cap: null, capUsedBps: null },
    { key: 'b', label: 'Groceries', total: LKR(1_842_000), count: 9, cap: LKR(2_500_000), capUsedBps: 7368 },
    { key: 'c', label: 'Eating out', total: LKR(986_000), count: 11, cap: LKR(800_000), capUsedBps: 12_325 },
    { key: 'd', label: 'Health', total: LKR(215_000), count: 1, cap: null, capUsedBps: null },
    { key: 'e', label: 'Phone', total: LKR(400_000), count: 1, cap: null, capUsedBps: null },
    { key: 'f', label: 'Refunds only', total: LKR(0), count: 1, cap: null, capUsedBps: null },
  ]);

  it('shows the biggest categories first and counts the rest', () => {
    const s = spendingSummary(r);
    expect(s.rows.map((row) => row.key)).toStrictEqual(['b', 'c', 'a', 'e']);
    expect(s.more).toBe(1);
  });

  it('measures capped categories against their cap', () => {
    const [groceries] = spendingSummary(r).rows;
    expect(groceries?.cap).toStrictEqual({ limit: LKR(2_500_000), fill: 73, over: false });
  });

  it('flags and clamps categories over their cap', () => {
    const [, eating] = spendingSummary(r).rows;
    expect(eating?.cap?.over).toBe(true);
    expect(eating?.cap?.fill).toBe(100);
  });

  it('gives uncapped categories no bar at all', () => {
    expect(spendingSummary(r).rows[2]?.cap).toBeNull();
  });

  it('copes with nothing spent', () => {
    expect(spendingSummary(report([]))).toStrictEqual({ rows: [], more: 0 });
  });
});
