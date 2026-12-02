import { describe, expect, it } from 'vitest';
import { isActivePath, NAV_ITEMS } from './nav.ts';

describe('isActivePath', () => {
  it('matches home exactly', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/timeline', '/')).toBe(false);
  });

  it('matches a section and its children', () => {
    expect(isActivePath('/import', '/import')).toBe(true);
    expect(isActivePath('/import/0b3f1c2e-0007-4000-8000-000000000001', '/import')).toBe(true);
  });

  it('does not match lookalike prefixes', () => {
    expect(isActivePath('/imports', '/import')).toBe(false);
    expect(isActivePath('/questionsx', '/questions')).toBe(false);
  });

  it('has exactly one active item for every nav route', () => {
    for (const item of NAV_ITEMS) {
      expect(NAV_ITEMS.filter((other) => isActivePath(item.href, other.href))).toHaveLength(1);
    }
  });
});
