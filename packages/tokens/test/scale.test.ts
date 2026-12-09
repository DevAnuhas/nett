import { describe, expect, it } from 'vitest';
import { INSTITUTION_TILE } from '../../core/src/institution-tile.ts';
import { contrastRatio } from '../src/contrast.ts';
import { MOTION } from '../src/motion.ts';
import { MARK_GEOMETRY, MARK_TILE, RADII, SPACING } from '../src/shape.ts';
import { FONT_FAMILIES, HERO_FIGURE_PARTS, OUTFIT_WEIGHTS, TYPE_ROLES, heroFigureRole } from '../src/type.ts';

/** The roles whose size is outside the range tokens.md gives for them. */
function rolesOutsideTheirRange(): string[] {
  return Object.entries(TYPE_ROLES)
    .filter(
      ([, role]) => 'sizeRange' in role && (role.size < role.sizeRange[0] || role.size > role.sizeRange[1]),
    )
    .map(([name]) => name);
}

/** The roles set in a family, by name. */
function rolesIn(family: 'outfit' | 'text'): string[] {
  return Object.entries(TYPE_ROLES)
    .filter(([, role]) => role.family === family)
    .map(([name]) => name);
}

describe('type', () => {
  it('holds the type roles of tokens.md, and nothing it does not state', () => {
    expect(TYPE_ROLES).toStrictEqual({
      heroFigure: { family: 'outfit', weight: 300, size: 68, tracking: -0.03 },
      heroLong: { family: 'outfit', weight: 300, size: 54, tracking: -0.03 },
      heroVeryLong: { family: 'outfit', weight: 400, size: 44, tracking: -0.03 },
      heroHeading: { family: 'text', weight: 500, size: 16, sizeRange: [16, 17] },
      screenTitle: { family: 'outfit', weight: 600, size: 30, tracking: -0.02 },
      sectionHeading: { family: 'text', weight: 600, size: 15 },
      smallHeading: { family: 'text', weight: 600, size: 13 },
      rowAmount: { family: 'outfit', weight: 600, size: 16 },
      rowTitle: { family: 'text', weight: 600, size: 16 },
      body: { family: 'text', weight: 400, size: 16, sizeRange: [16, 17] },
      supporting: { family: 'text', weight: 400, size: 14, sizeRange: [13, 14] },
      button: { family: 'text', weight: 600, size: 17 },
    });
  });

  it('keeps Outfit for the hero figure, screen titles and amounts: every heading in a list is the text family', () => {
    expect(rolesIn('outfit')).toStrictEqual([
      'heroFigure',
      'heroLong',
      'heroVeryLong',
      'screenTitle',
      'rowAmount',
    ]);
  });

  it('keeps each size inside the range tokens.md gives for it', () => {
    expect(rolesOutsideTheirRange()).toStrictEqual([]);
  });

  it('uses only the three Outfit weights that are loaded', () => {
    const used = Object.values(TYPE_ROLES)
      .filter((role) => role.family === 'outfit')
      .map((role) => role.weight);
    expect([OUTFIT_WEIGHTS, used.filter((weight) => !OUTFIT_WEIGHTS.includes(weight))]).toStrictEqual([
      [300, 400, 600],
      [],
    ]);
  });

  it.each([
    [1, 'heroFigure'],
    [6, 'heroFigure'],
    [7, 'heroLong'],
    [8, 'heroVeryLong'],
    [12, 'heroVeryLong'],
  ] as const)('steps the hero figure down by its digits: %d digits is %s', (digits, role) => {
    expect(heroFigureRole(digits)).toBe(role);
  });

  it.each([0, -1, 2.5, Number.NaN])('refuses %j as a digit count', (digits) => {
    expect(() => heroFigureRole(digits)).toThrow('not a digit count');
  });

  it('sets the hero figure smaller only as it gets longer, and never under 44', () => {
    expect([
      TYPE_ROLES.heroFigure.size,
      TYPE_ROLES.heroLong.size,
      TYPE_ROLES.heroVeryLong.size,
    ]).toStrictEqual([68, 54, 44]);
  });

  it('sizes "Rs" at 36% of the hero figure and the cents of an exact figure at 46%', () => {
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
      nameAmountGap: 8,
      mark: 40,
      minTapTarget: 44,
      sheetOverlap: 28,
      primaryButtonHeight: 56,
    });
    expect(Object.values(SPACING).filter((value) => value % SPACING.grid !== 0)).toStrictEqual([]);
  });

  it('lets the sheet overlap the slab by its own corner radius', () => {
    expect(SPACING.sheetOverlap).toBe(RADII.sheet);
  });

  it('draws the brand mark as two bars, each 80% of its width, rounded by a third of their height', () => {
    expect(MARK_GEOMETRY).toStrictEqual({ barWidthRatio: 0.8, barRadiusOfHeight: 1 / 3 });
  });
});

describe('the mark tile', () => {
  it('is the one tile every app reads from core (D-130): the design system adds nothing to it', () => {
    expect(MARK_TILE).toStrictEqual({
      cornerRadius: INSTITUTION_TILE.cornerRadius,
      logoInset: INSTITUTION_TILE.logo.inset,
      glyph: INSTITUTION_TILE.glyph.size,
      plate: INSTITUTION_TILE.colors.plate,
      hairline: INSTITUTION_TILE.colors.hairline,
      ink: INSTITUTION_TILE.colors.ink,
    });
  });

  it('is as wide on the web as core says', () => {
    expect(SPACING.mark).toBe(INSTITUTION_TILE.size.webPx);
  });

  it('keeps its ink at the 17.9 tokens.md states on its plate, to within a tenth, in both themes', () => {
    expect(Math.abs(contrastRatio(MARK_TILE.ink, MARK_TILE.plate) - 17.9)).toBeLessThan(0.1);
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
