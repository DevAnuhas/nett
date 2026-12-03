import { describe, expect, it } from 'vitest';
import { formatShortDate } from '@/lib/format/dates';
import { rangeLabel } from './range-label';

const TODAY = '2026-12-03';

describe('rangeLabel', () => {
  it('says "Any date" with no bounds', () => {
    expect(rangeLabel({ from: null, to: null }, TODAY)).toBe('Any date');
  });

  it('names both ends of a range, or the one day when they are the same', () => {
    const nov3 = formatShortDate('2026-11-03', TODAY);
    const nov9 = formatShortDate('2026-11-09', TODAY);
    expect(rangeLabel({ from: '2026-11-03', to: '2026-11-09' }, TODAY)).toBe(`${nov3} to ${nov9}`);
    expect(rangeLabel({ from: '2026-11-03', to: '2026-11-03' }, TODAY)).toBe(nov3);
  });

  it('says From or Until for an open end', () => {
    expect(rangeLabel({ from: '2026-11-03', to: null }, TODAY)).toBe(
      `From ${formatShortDate('2026-11-03', TODAY)}`,
    );
    expect(rangeLabel({ from: null, to: '2026-11-09' }, TODAY)).toBe(
      `Until ${formatShortDate('2026-11-09', TODAY)}`,
    );
  });
});
