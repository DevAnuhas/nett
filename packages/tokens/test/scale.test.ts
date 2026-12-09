import { describe, expect, it } from 'vitest';
import { MOTION } from '../src/motion.ts';
import { MARK_GEOMETRY, RADII, SPACING } from '../src/shape.ts';
import { FONT_FAMILIES, HERO_FIGURE_PARTS, OUTFIT_WEIGHTS, TYPE_ROLES } from '../src/type.ts';

/** The roles whose size is outside the range tokens.md gives for them. */
function rolesOutsideTheirRange(): string[] {
  return Object.entries(TYPE_ROLES)
    .filter(
      ([, role]) => 'sizeRange' in role && (role.size < role.sizeRange[0] || role.size > role.sizeRange[1]),
    )
    .map(([name]) => name);
}

describe('type', () => {
  it('holds the type roles of tokens.md, and nothing it does not state', () => {
    expect(TYPE_ROLES).toStrictEqual({
      heroFigure: { family: 'outfit', weight: 300, size: 70, lineHeight: 70, tracking: -0.03 },
      heroSmaller: { family: 'outfit', weight: 300, size: 54, lineHeight: 54 },
      screenTitle: { family: 'outfit', weight: 600, size: 30, lineHeight: 30, tracking: -0.02 },
      sectionTitle: { family: 'outfit', weight: 600, size: 19, lineHeight: 23 },
      rowAmount: { family: 'outfit', weight: 600, size: 16, lineHeight: 20 },
      rowTitle: { family: 'text', weight: 600, size: 16, lineHeight: 20 },
      body: { family: 'text', weight: 400, size: 16, sizeRange: [16, 17] },
      supporting: { family: 'text', weight: 400, size: 14, sizeRange: [13, 14] },
      button: { family: 'text', weight: 600, size: 17 },
    });
  });

  it('keeps each size inside the range tokens.md gives for it', () => {
    expect(rolesOutsideTheirRange()).toStrictEqual([]);
  });

  it('uses only the three Outfit weights that are loaded', () => {
    const used = Object.values(TYPE_ROLES)
      .filter((role) => role.family === 'outfit')
      .map((role) => role.weight);
    expect([OUTFIT_WEIGHTS, used.filter((weight) => !OUTFIT_WEIGHTS.includes(weight))]).toStrictEqual([
      [300, 500, 600],
      [],
    ]);
  });

  it('never sets the hero figure smaller than 54', () => {
    expect(Math.min(TYPE_ROLES.heroFigure.size, TYPE_ROLES.heroSmaller.size)).toBe(54);
  });

  it('sizes "Rs" at 36% of the hero figure and the cents at 46%', () => {
    expect(HERO_FIGURE_PARTS).toStrictEqual({ currencyScale: 0.36, centsScale: 0.46 });
  });

  it('names Outfit for figures and titles, and Inter for text on the web', () => {
    expect(FONT_FAMILIES).toStrictEqual({ outfit: 'Outfit', text: 'Inter' });
  });
});

describe('shape', () => {
  it('holds the radii of tokens.md', () => {
    expect(RADII).toStrictEqual({ pill: 9999, card: 24, bankTile: 20, sheet: 28 });
  });

  it('sits on a 4-point grid', () => {
    expect(SPACING).toStrictEqual({
      grid: 4,
      screenEdge: 16,
      slab: 20,
      markGap: 12,
      mark: 40,
      markInline: 24,
      minTapTarget: 44,
      sheetOverlap: 28,
      primaryButtonHeight: 56,
    });
    expect(Object.values(SPACING).filter((value) => value % SPACING.grid !== 0)).toStrictEqual([]);
  });

  it('lets the sheet overlap the slab by its own corner radius', () => {
    expect(SPACING.sheetOverlap).toBe(RADII.sheet);
  });

  it('draws the mark as two bars, each 80% of its width, rounded by a third of their height', () => {
    expect(MARK_GEOMETRY).toStrictEqual({ barWidthRatio: 0.8, barRadiusOfHeight: 1 / 3 });
  });
});

describe('motion', () => {
  it('holds the timings of tokens.md, in milliseconds, and only the easings it states', () => {
    expect(MOTION).toStrictEqual({
      tap: { duration: 120 },
      heroRoll: { duration: 400, easing: 'ease-out' },
      glowBreathe: { duration: 900, iterations: 1 },
      progressFill: { duration: 320, easing: 'ease-out' },
      signInStagger: { duration: 60 },
    });
  });
});
