/**
 * Nett's shape, from docs/design/tokens.md and components.md. Surfaces are flat and told apart by
 * hairlines; shadows are only for things that float.
 */

/** Corner radii. Buttons, chips and the search field are full pills. */
export const RADII = {
  pill: 9999,
  /** Cards and list groups. */
  card: 24,
  /** The bank tile in the picker. Not the mark tile, whose corners are a share of its side (MARK_TILE). */
  bankTile: 20,
  /** The sheet's top corners. */
  sheet: 28,
} as const;

/** Spacing sits on a 4-point grid. */
export const SPACING = {
  grid: 4,
  /** At the screen edge. */
  screenEdge: 16,
  /** On the slab. */
  slab: 20,
  /** Between a mark and its text. */
  markGap: 12,
  /** Between a name and its amount. */
  nameAmountGap: 8,
  /** A mark, of every kind: the tile, this wide on the web. */
  mark: 40,
  /** Nothing tappable is smaller than this, either way. */
  minTapTarget: 44,
  /** How far the sheet slides over the slab. */
  sheetOverlap: 28,
  primaryButtonHeight: 56,
} as const;

/**
 * Every mark is one shape and one size: the tile. A bank, wallet, person or cash is a logo, letters
 * or a glyph on the white plate; a category is a glyph on the tile in the category's colour.
 *
 * The plate's colours and the exact numbers are fixed by packages/core/src/institution-tile.ts
 * (D-130), which every app reads: they are not theme tokens and the design system adds nothing to
 * them. These shares restate that file for stylesheets, and test/shape.test.ts holds them to it.
 */
export const MARK_TILE = {
  /** Corners, as a share of the side. */
  cornerRadius: 0.22,
  /** The plate's margin around a logo, as a share of the side. */
  logoInset: 0.12,
  /** A glyph's size, as a share of the side. */
  glyph: 0.5,
  /** White in both themes: logos are drawn for a white ground. */
  plate: '#FFFFFF',
  /** The light theme's hairline, in both themes. */
  hairline: '#D9E2DC',
  /** Nett's ink, in both themes: letters and glyphs on the plate. */
  ink: '#0E1A14',
} as const;

/**
 * The brand mark: two bars, each 80% of the mark's width, the top one shifted right and mint, the bottom
 * one in the text colour. Each bar's corners are a third of its height.
 */
export const MARK_GEOMETRY = { barWidthRatio: 0.8, barRadiusOfHeight: 1 / 3 } as const;
