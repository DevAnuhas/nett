/**
 * Nett's type, from docs/design/tokens.md. Outfit carries the hero figure, titles, amounts and the
 * wordmark. Text is Inter on the web and the system font on iPhone ('text' below).
 *
 * Only what tokens.md states is here: a role without a line height or tracking in its table has
 * none in this file.
 */

export const FONT_FAMILIES = { outfit: 'Outfit', text: 'Inter' } as const;
export type FontFamily = keyof typeof FONT_FAMILIES;

/** The Outfit weights each app loads: light for the hero figure, medium for it under Bold Text, semibold for titles. */
export const OUTFIT_WEIGHTS: readonly number[] = [300, 500, 600];

export interface TypeRole {
  readonly family: FontFamily;
  readonly weight: number;
  /** Points on iPhone, CSS pixels on the web. */
  readonly size: number;
  /** The range tokens.md gives, where it gives one. `size` is the web's pick inside it. */
  readonly sizeRange?: readonly [number, number];
  readonly lineHeight?: number;
  /** Letter spacing as a share of the size: -0.03 is -3%. */
  readonly tracking?: number;
}

export const TYPE_ROLES = {
  /** One per screen, on the slab. Tabular, one line. */
  heroFigure: { family: 'outfit', weight: 300, size: 70, lineHeight: 70, tracking: -0.03 },
  /** Spending, onboarding steps. The hero figure is never smaller than this. */
  heroSmaller: { family: 'outfit', weight: 300, size: 54, lineHeight: 54 },
  screenTitle: { family: 'outfit', weight: 600, size: 30, lineHeight: 30, tracking: -0.02 },
  sectionTitle: { family: 'outfit', weight: 600, size: 19, lineHeight: 23 },
  /** Tabular, one line, never wraps. */
  rowAmount: { family: 'outfit', weight: 600, size: 16, lineHeight: 20 },
  rowTitle: { family: 'text', weight: 600, size: 16, lineHeight: 20 },
  body: { family: 'text', weight: 400, size: 16, sizeRange: [16, 17] },
  /** Muted. */
  supporting: { family: 'text', weight: 400, size: 14, sizeRange: [13, 14] },
  button: { family: 'text', weight: 600, size: 17 },
} as const satisfies Record<string, TypeRole>;

export type TypeRoleName = keyof typeof TYPE_ROLES;

/** The parts of the hero figure, as shares of its size: a small "Rs" before it, smaller dimmed cents after. */
export const HERO_FIGURE_PARTS = { currencyScale: 0.36, centsScale: 0.46 } as const;
