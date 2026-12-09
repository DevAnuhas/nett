/**
 * Nett's type, from docs/design/tokens.md. Outfit carries the hero figure, screen titles, amounts,
 * the wordmark and marketing headlines. Everything else, headings included, is the text family:
 * Inter on the web and the system font on iPhone ('text' below).
 *
 * Only what tokens.md states is here: it gives sizes, not line heights, so this file has none.
 * Headings are never muted, never capitals, never letter-spaced.
 */

export const FONT_FAMILIES = { outfit: 'Outfit', text: 'Inter' } as const;
export type FontFamily = keyof typeof FONT_FAMILIES;

/**
 * The Outfit weights each app loads: light for the hero figure, regular for a very long one (and
 * for the hero figure under Bold Text, which steps up one weight), semibold for titles and amounts.
 */
export const OUTFIT_WEIGHTS: readonly number[] = [300, 400, 600];

export interface TypeRole {
  readonly family: FontFamily;
  readonly weight: number;
  /** Points on iPhone, CSS pixels on the web. */
  readonly size: number;
  /** The range tokens.md gives, where it gives one. `size` is the web's pick inside it. */
  readonly sizeRange?: readonly [number, number];
  /** Letter spacing as a share of the size: -0.03 is -3%. */
  readonly tracking?: number;
}

export const TYPE_ROLES = {
  /** One per screen, on the slab: up to six digits. Tabular, one line. */
  heroFigure: { family: 'outfit', weight: 300, size: 68, tracking: -0.03 },
  /** Seven digits, and exact totals such as Spending's. */
  heroLong: { family: 'outfit', weight: 300, size: 54, tracking: -0.03 },
  /** Eight digits or more. Regular, so the strokes still read. */
  heroVeryLong: { family: 'outfit', weight: 400, size: 44, tracking: -0.03 },
  /** The words over the hero figure: the slab's text colour, never muted. */
  heroHeading: { family: 'text', weight: 500, size: 16, sizeRange: [16, 17] },
  screenTitle: { family: 'outfit', weight: 600, size: 30, tracking: -0.02 },
  /** Ink, sentence case, straight on the sheet above a card. */
  sectionHeading: { family: 'text', weight: 600, size: 15 },
  /** Menu labels, step lines. */
  smallHeading: { family: 'text', weight: 600, size: 13 },
  /** Tabular, one line. */
  rowAmount: { family: 'outfit', weight: 600, size: 16 },
  /** It wraps: a name is never cut with an ellipsis where the row can wrap. */
  rowTitle: { family: 'text', weight: 600, size: 16 },
  body: { family: 'text', weight: 400, size: 16, sizeRange: [16, 17] },
  /** Muted. */
  supporting: { family: 'text', weight: 400, size: 14, sizeRange: [13, 14] },
  /** The label wraps; it never breaks inside an amount. */
  button: { family: 'text', weight: 600, size: 17 },
} as const satisfies Record<string, TypeRole>;

export type TypeRoleName = keyof typeof TYPE_ROLES;

/**
 * The parts of a hero figure, as shares of its size: a small "Rs" before it and, only on an exact
 * figure, smaller dimmed cents after. Safe to spend is an estimate in whole rupees and has none.
 */
export const HERO_FIGURE_PARTS = { currencyScale: 0.36, centsScale: 0.46 } as const;

/**
 * The hero figure steps down as it gets longer, by the digits of its whole part: 68 up to six, 54
 * at seven, 44 from eight. Measured to fit a 320-point phone with its "Rs".
 */
export function heroFigureRole(wholeDigits: number): 'heroFigure' | 'heroLong' | 'heroVeryLong' {
  if (!Number.isInteger(wholeDigits) || wholeDigits < 1) throw new Error(`not a digit count: ${wholeDigits}`);
  if (wholeDigits <= 6) return 'heroFigure';
  return wholeDigits === 7 ? 'heroLong' : 'heroVeryLong';
}
