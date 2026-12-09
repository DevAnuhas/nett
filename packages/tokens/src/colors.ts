/**
 * Nett's colours, from docs/design/tokens.md: the roles in light and dark, the slab, and the eight
 * category colours. A component names a role, never a hex value.
 *
 * The dark column is the owner's Deep forest, value for value. Eight of them are pinned by
 * test/colors.test.ts and may not move: page, card, raised, line, text, muted, the mint fill and
 * the ink on it.
 */

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** One colour in each theme, as #RRGGBB. */
export interface ThemedColor {
  readonly light: string;
  readonly dark: string;
}

/** A colour painted at an opacity over whatever is under it. */
export interface TranslucentColor {
  readonly color: string;
  readonly alpha: number;
}

export const COLOR_ROLES = {
  /** The sheet and the screen background. */
  page: { light: '#F4F7F5', dark: '#070C0A' },
  /** Cards and list groups. */
  card: { light: '#FFFFFF', dark: '#0E1512' },
  /** Fills, the segmented control, skeleton shapes. */
  raised: { light: '#EAF0EC', dark: '#141D19' },
  /** Hairlines. */
  line: { light: '#D9E2DC', dark: '#1E2923' },
  /** Body text and amounts. */
  text: { light: '#0E1A14', dark: '#E8EFEA' },
  /** Supporting text. */
  muted: { light: '#4A5850', dark: '#A9B6AE' },
  /** Links, the selected tab, small accents. Mint itself is unreadable as text on a light ground. */
  accentText: { light: '#187A42', dark: '#86E3A8' },
  /** The one primary button and the selected chip. A fill, never text. */
  actionFill: { light: '#86E3A8', dark: '#86E3A8' },
  /** Text and icons on the action fill. */
  onAction: { light: '#06130C', dark: '#06130C' },
  /** "+Rs" amounts and verified marks. */
  moneyIn: { light: '#187A42', dark: '#86E3A8' },
  /** Does not add up, open questions, errors. Amber: no amount and no error is ever red. */
  attention: { light: '#8A5300', dark: '#E9B860' },
  /** A figure that may be out of date. */
  warning: { light: '#7A5600', dark: '#F0C45C' },
} as const satisfies Record<string, ThemedColor>;

export type ColorRole = keyof typeof COLOR_ROLES;

/** The value of a role in a theme. */
export function color(role: ColorRole, theme: Theme): string {
  return COLOR_ROLES[role][theme];
}

const MINT = COLOR_ROLES.actionFill.dark;
const WHITE = '#FFFFFF';

/**
 * The lit slab that opens a main screen. Always dark, in both themes. The glow is three still
 * gradients: light, not elevation. Lime exists only in the glint.
 */
export const SLAB = {
  groundTop: '#0C1612',
  groundBottom: COLOR_ROLES.page.dark,
  /** A soft ellipse behind the hero figure. 24%, not more: at 30% muted labels over it fall to 4.0:1. */
  glowMain: { color: MINT, alpha: 0.24 },
  /** Smaller, top right. */
  glowGlint: { color: '#C9F26A', alpha: 0.2 },
  /** Wide, along the bottom edge. */
  glowFloor: { color: MINT, alpha: 0.1 },
  text: COLOR_ROLES.text.dark,
  muted: COLOR_ROLES.muted.dark,
  /** The "over today's share" line: amber on the slab. */
  attention: '#F0C45C',
  heroFigure: '#F4FAF6',
  /** The hero figure's halo: a text shadow of `0 0 <blur>px` in this colour. */
  heroHalo: { blur: 34, color: MINT, alpha: 0.45 },
  /** Buttons and the search field on the slab. */
  fill: { color: WHITE, alpha: 0.07 },
  /** Tracks and ghost bars on the slab. */
  fillStrong: { color: WHITE, alpha: 0.14 },
} as const;

/**
 * A category mark is the tile's shape filled with the category's colour, with a glyph in
 * ON_CATEGORY: solid, never a pale wash. An account never takes a category colour: it has its
 * bank's logo, on the white tile.
 */
export const CATEGORY_COLORS = {
  violet: { light: '#6C4DF0', dark: '#B3A1FF' },
  blue: { light: '#1A66E0', dark: '#7DB4FF' },
  teal: { light: '#0A7D72', dark: '#5AD8C6' },
  green: { light: '#147C3F', dark: MINT },
  amber: { light: '#9A6700', dark: '#F0C45C' },
  orange: { light: '#C24A06', dark: '#FFA36B' },
  pink: { light: '#C92E77', dark: '#FF8FBD' },
  slate: { light: '#5E6B64', dark: COLOR_ROLES.muted.dark },
} as const satisfies Record<string, ThemedColor>;

export type CategoryColor = keyof typeof CATEGORY_COLORS;

/** The glyph on a category's tile: white in light, ink in dark. */
export const ON_CATEGORY = { light: WHITE, dark: COLOR_ROLES.onAction.dark } as const satisfies ThemedColor;
