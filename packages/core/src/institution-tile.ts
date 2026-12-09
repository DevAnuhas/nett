/**
 * The one tile every bank, card network, wallet and place mark sits on, and the monogram it shows
 * when there is no logo (owner, 9 Dec 2026; D-130). Both apps draw it from these numbers, in both
 * themes. Pure and free of the parser registry, so the browser can load it.
 */
import type { Institution } from './institutions.ts';

/** The most letters a monogram shows: always one line on the tile (owner, 9 Dec 2026). */
export const MONOGRAM_MAX_LETTERS = 3;

const MINOR_WORDS: ReadonlySet<string> = new Set(['of', 'the', 'and', '&']);
const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Letters as people see them ("É", "😀"), not UTF-16 units. */
function letters(text: string): string[] {
  return Array.from(GRAPHEMES.segment(text), (s) => s.segment);
}

/**
 * The tile text for a bank, card or wallet without a logo, and for places that are not
 * institutions (cash, people: no short code). The iPhone's rule exactly (NettKit `Monogram`):
 * the short code when it has at most three letters, else the name's initials (minor words
 * skipped, at most three) when there are two or more, else the short code's first two letters,
 * else the lone initial, else "?".
 */
export function monogram(name: string, shortCode: string | null): string {
  const code = letters(shortCode ?? '');
  if (code.length > 0 && code.length <= MONOGRAM_MAX_LETTERS) return code.join('');
  const initials = name
    .split(/\s+/u)
    .filter((word) => word !== '' && !MINOR_WORDS.has(word.toLowerCase()))
    .map((word) => (letters(word)[0] ?? '').toUpperCase());
  if (initials.length >= 2) return initials.slice(0, MONOGRAM_MAX_LETTERS).join('');
  if (code.length > 0) return code.slice(0, 2).join('');
  return initials[0] ?? '?';
}

/**
 * The one tile every bank, card, wallet and place mark sits on, in both apps and both themes
 * (owner, 9 Dec 2026; D-130). Shares are of the tile's side. Logos are drawn for white, so the
 * plate is white in dark mode too, and the letters and glyphs on it keep Nett's ink in both.
 */
export const INSTITUTION_TILE = {
  /** The side: 40 CSS px in the web's rows, 32 pt on the iPhone (scaled with Dynamic Type there). */
  size: { webPx: 40, iosPt: 32 },
  cornerRadius: 0.22,
  colors: {
    plate: '#FFFFFF',
    /** Nett's ink (the light theme's text): 17.9:1 on the plate. */
    ink: '#0E1A14',
    /** The light theme's hairline, around the plate. */
    hairline: '#D9E2DC',
  },
  /** The plate's margin around a logo, which keeps its aspect ratio. */
  logo: { inset: 0.12 },
  /**
   * Letters: one line, never wrapped. `size` is the point size for one or two letters; three are
   * drawn at `size * threeLetterScale`, so the widest three ("WWM") still fit between the margins.
   */
  monogram: { size: 0.38, threeLetterScale: 0.75, inset: 0.1 },
  /** A place's glyph (the cash note): a 20 px icon on the web's 40 px tile. */
  glyph: { size: 0.5 },
} as const;

/** The letters' point size, as a share of the tile, for this monogram. */
export function monogramLetterSize(text: string): number {
  const { size, threeLetterScale } = INSTITUTION_TILE.monogram;
  return letters(text).length >= MONOGRAM_MAX_LETTERS ? size * threeLetterScale : size;
}

/** What an institution's tile shows: its logo file, or its monogram. */
export type TileMark = { kind: 'logo'; file: string } | { kind: 'monogram'; text: string };

export function tileMark(institution: Pick<Institution, 'name' | 'shortCode' | 'logo'>): TileMark {
  return institution.logo === null
    ? { kind: 'monogram', text: monogram(institution.name, institution.shortCode) }
    : { kind: 'logo', file: institution.logo };
}
