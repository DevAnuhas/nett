import { describe, expect, it } from 'vitest';
import { isActivePath, isMoreActive, MORE_ITEMS, NAV_ITEMS, TAB_END, TAB_START } from './nav.ts';

describe('isActivePath', () => {
  it('matches home exactly', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/timeline', '/')).toBe(false);
  });

  it('matches a section and its children', () => {
    expect(isActivePath('/import', '/import')).toBe(true);
    expect(isActivePath('/settings/shortcut', '/settings')).toBe(true);
  });

  it('does not match lookalike prefixes', () => {
    expect(isActivePath('/imports', '/import')).toBe(false);
    expect(isActivePath('/planning', '/plan')).toBe(false);
  });

  it('has exactly one active item for every route', () => {
    for (const item of NAV_ITEMS) {
      expect(NAV_ITEMS.filter((other) => isActivePath(item.href, other.href))).toHaveLength(1);
    }
  });
});

describe('phone navigation', () => {
  it('reaches every page from the tab bar or the More sheet, once', () => {
    const phone = [...TAB_START, ...TAB_END, ...MORE_ITEMS].map((i) => i.href).toSorted();
    expect(phone).toStrictEqual(NAV_ITEMS.map((i) => i.href).toSorted());
  });

  it('lights More for pages that live in it', () => {
    expect(isMoreActive('/people')).toBe(true);
    expect(isMoreActive('/settings/shortcut')).toBe(true);
    expect(isMoreActive('/timeline')).toBe(false);
  });
});
