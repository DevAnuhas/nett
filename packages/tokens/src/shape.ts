/**
 * Nett's shape, from docs/design/tokens.md and components.md. Surfaces are flat and told apart by
 * hairlines; shadows are only for things that float.
 */

/** Corner radii. Buttons, chips, the search field and keypad keys are full pills. */
export const RADII = {
  pill: 9999,
  /** Cards and list groups. */
  card: 24,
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
  /** A category or logo mark: a circle this wide. */
  mark: 40,
  /** The same mark inside a line of text or a form row. */
  markInline: 24,
  /** Nothing tappable is smaller than this, either way. */
  minTapTarget: 44,
  /** How far the sheet slides over the slab. */
  sheetOverlap: 28,
  primaryButtonHeight: 56,
} as const;

/**
 * The mark: two bars, each 80% of the mark's width, the top one shifted right and mint, the bottom
 * one in the text colour. Each bar's corners are a third of its height.
 */
export const MARK_GEOMETRY = { barWidthRatio: 0.8, barRadiusOfHeight: 1 / 3 } as const;
