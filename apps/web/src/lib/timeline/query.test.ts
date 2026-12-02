import { describe, expect, it } from 'vitest';
import { isFiltered, parseTimelineQuery, timelineHref, toFilter } from './query.ts';

const A = '0b3f1c2e-0001-4000-8000-000000000001';
const T = '0b3f1c2e-0006-4000-8000-000000000012';

describe('parseTimelineQuery', () => {
  it('reads every field', () => {
    const q = parseTimelineQuery({
      q: 'cafe',
      account: A,
      state: 'estimated',
      from: '2026-11-01',
      to: '2026-11-30',
      t: T,
    });
    expect(q).toStrictEqual({
      search: 'cafe',
      account: A,
      category: null,
      person: null,
      state: 'estimated',
      from: '2026-11-01',
      to: '2026-11-30',
      cursor: null,
      open: T,
    });
  });

  it('drops values that are not what they claim to be', () => {
    const q = parseTimelineQuery({ account: "1' or 1=1", state: 'deleted', from: '2026-02-30', t: 'abc' });
    expect([q.account, q.state, q.from, q.open]).toStrictEqual([null, null, null, null]);
  });

  it('ignores repeated parameters and caps the search', () => {
    const q = parseTimelineQuery({ q: ['a', 'b'], account: [A, A] });
    expect(q.search).toBe('');
    expect(q.account).toBeNull();
    expect(parseTimelineQuery({ q: 'x'.repeat(500) }).search).toHaveLength(100);
  });

  it('swaps a reversed date range', () => {
    const q = parseTimelineQuery({ from: '2026-11-30', to: '2026-11-01' });
    expect([q.from, q.to]).toStrictEqual(['2026-11-01', '2026-11-30']);
  });
});

describe('toFilter', () => {
  it('maps to the server filter with a page size', () => {
    expect(toFilter(parseTimelineQuery({ q: 'cafe', state: 'void' }))).toStrictEqual({
      limit: 50,
      search: 'cafe',
      state: ['void'],
    });
  });
});

describe('timelineHref', () => {
  const base = parseTimelineQuery({ q: 'cafe', cursor: 'page-2' });

  it('opens a transaction without losing the filters or the page', () => {
    expect(timelineHref(base, { open: T })).toBe(`/timeline?q=cafe&cursor=page-2&t=${T}`);
  });

  it('resets paging when a filter changes', () => {
    expect(timelineHref(base, { account: A })).toBe(`/timeline?q=cafe&account=${A}`);
  });

  it('is plain /timeline with nothing set', () => {
    expect(timelineHref(parseTimelineQuery({}), {})).toBe('/timeline');
  });

  it('round-trips through parse', () => {
    const href = timelineHref(base, { state: 'needs_review', from: '2026-11-01' });
    const params = Object.fromEntries(new URL(href, 'https://x.example').searchParams);
    expect(parseTimelineQuery(params)).toStrictEqual({
      ...base,
      state: 'needs_review',
      from: '2026-11-01',
      cursor: null,
    });
  });
});

describe('isFiltered', () => {
  it('ignores the open sheet and the page', () => {
    expect(isFiltered(parseTimelineQuery({ t: T, cursor: 'x' }))).toBe(false);
    expect(isFiltered(parseTimelineQuery({ q: 'a' }))).toBe(true);
  });
});
