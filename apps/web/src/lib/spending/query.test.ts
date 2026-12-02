import { describe, expect, it } from 'vitest';
import { parseSpendingView, spendingHref } from './query.ts';

const TODAY = '2026-12-02';

describe('parseSpendingView', () => {
  it('defaults to this cycle by category, letting the server pick the dates', () => {
    expect(parseSpendingView({}, TODAY)).toStrictEqual({
      period: 'cycle',
      by: 'category',
      from: null,
      to: null,
      query: { groupBy: 'category', includeProjects: false },
    });
  });

  it('runs this month from the first to today', () => {
    expect(parseSpendingView({ period: 'month' }, TODAY).query).toStrictEqual({
      groupBy: 'category',
      includeProjects: false,
      from: '2026-12-01',
      to: '2026-12-02',
    });
  });

  it('includes projects only when grouping by project', () => {
    expect(parseSpendingView({ by: 'project' }, TODAY).query.includeProjects).toBe(true);
    expect(parseSpendingView({ by: 'merchant' }, TODAY).query.includeProjects).toBe(false);
  });

  it('falls back to the cycle when a custom range is incomplete or invalid', () => {
    expect(parseSpendingView({ period: 'custom', from: '2026-11-01' }, TODAY).period).toBe('cycle');
    expect(parseSpendingView({ period: 'custom', from: '2026-02-30', to: '2026-03-01' }, TODAY).period).toBe(
      'cycle',
    );
  });

  it('swaps a reversed custom range', () => {
    const v = parseSpendingView({ period: 'custom', from: '2026-11-30', to: '2026-11-01' }, TODAY);
    expect([v.from, v.to]).toStrictEqual(['2026-11-01', '2026-11-30']);
  });

  it('ignores unknown values', () => {
    expect(parseSpendingView({ period: 'year', by: 'colour' }, TODAY)).toMatchObject({
      period: 'cycle',
      by: 'category',
    });
  });
});

describe('spendingHref', () => {
  it('omits defaults', () => {
    expect(spendingHref({ period: 'cycle', by: 'category', from: null, to: null })).toBe('/spending');
  });

  it('carries custom ranges and grouping', () => {
    expect(spendingHref({ period: 'custom', by: 'merchant', from: '2026-11-01', to: '2026-11-30' })).toBe(
      '/spending?period=custom&from=2026-11-01&to=2026-11-30&by=merchant',
    );
  });
});
