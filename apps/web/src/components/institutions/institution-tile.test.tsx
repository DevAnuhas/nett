// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { Banknote } from 'lucide-react';
import { afterEach, describe, expect, it } from 'vitest';
import { INSTITUTION_TILE, monogramLetterSize } from '@nett/core/institution-tile.ts';
import type { TileContent } from './mark-tile';
import { InstitutionTile } from './institution-tile';
import { MarkTile } from './mark-tile';

const SIDE = INSTITUTION_TILE.size.webPx;
const { colors } = INSTITUTION_TILE;

/** A share of the tile in CSS px, to the hundredth (as the tile writes it). */
function px(share: number): string {
  return `${Math.round(share * SIDE * 100) / 100}px`;
}

const WITH_LOGO = { name: 'Sample Bank', shortCode: 'SB', logo: 'sample.png' };
const TWO_LETTERS = { name: 'Sample Bank', shortCode: 'SB', logo: null };
const LONG_CODE = { name: 'DFCC Bank', shortCode: 'DFCC', logo: null };
const THREE_LETTERS = { name: 'Pan Asia Bank', shortCode: 'PABC', logo: null };
const CASH: TileContent = { kind: 'glyph', icon: Banknote };

/** Each kind of mark a tile draws: a logo, a monogram (two and three letters) and a glyph. */
function renderTiles() {
  return render(
    <div>
      <InstitutionTile institution={WITH_LOGO} />
      <InstitutionTile institution={TWO_LETTERS} />
      <InstitutionTile institution={LONG_CODE} />
      <InstitutionTile institution={THREE_LETTERS} />
      <MarkTile mark={CASH} />
    </div>,
  );
}

function tiles(container: HTMLElement): HTMLElement[] {
  return [...(container.firstElementChild?.children ?? [])].filter((el) => el instanceof HTMLElement);
}

/** A colour as the DOM reports it, for comparing with core's hex values. */
function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

function sameColour(actual: string, hex: string): boolean {
  return actual.toLowerCase() === hex.toLowerCase() || actual === rgb(hex);
}

describe('<InstitutionTile> (one tile for every mark, D-130)', () => {
  afterEach(() => {
    cleanup();
    delete document.documentElement.dataset.theme;
  });

  it('draws logos, monograms and glyphs on the same plate and hairline, hidden from screen readers', () => {
    const { container } = renderTiles();
    for (const tile of tiles(container)) {
      expect(sameColour(tile.style.backgroundColor, colors.plate)).toBe(true);
      expect(sameColour(tile.style.borderColor, colors.hairline)).toBe(true);
      expect(tile.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('gives every tile the same size and corners', () => {
    const { container } = renderTiles();
    const shapes = tiles(container).map((t) => [t.style.width, t.style.height, t.style.borderRadius]);
    expect(shapes).toStrictEqual(shapes.map(() => [px(1), px(1), px(INSTITUTION_TILE.cornerRadius)]));
  });

  it('looks the same in light and dark: nothing on it follows the theme', () => {
    document.documentElement.dataset.theme = 'light';
    const light = renderTiles().container.innerHTML;
    cleanup();
    document.documentElement.dataset.theme = 'dark';
    const dark = renderTiles().container.innerHTML;
    expect(dark).toBe(light);
    // No theme tokens either: every colour is core's, fixed.
    expect(light).not.toMatch(/\b(?:bg-muted|text-muted-foreground|bg-card|border-border|dark:)/u);
  });

  it('inks letters and glyphs in the same fixed colour', () => {
    const { container } = renderTiles();
    const [, two, , three, glyph] = tiles(container);
    for (const tile of [two, three, glyph]) expect(sameColour(tile!.style.color, colors.ink)).toBe(true);
  });

  it('shows the logo through <img> only, inside the plate margin', () => {
    const { container } = renderTiles();
    const [logo] = tiles(container);
    const img = logo!.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/institutions/sample.png');
    expect(img?.getAttribute('alt')).toBe('');
    expect(logo!.style.padding).toBe(px(INSTITUTION_TILE.logo.inset));
  });

  it('writes at most three letters on one line, three a little smaller', () => {
    const { container } = renderTiles();
    const [, two, dfcc, three] = tiles(container);
    expect([two, dfcc, three].map((t) => t!.textContent)).toStrictEqual(['SB', 'DB', 'PAB']);
    for (const tile of [two, three]) expect(tile!.style.whiteSpace).toBe('nowrap');
    expect(two!.style.fontSize).toBe(px(monogramLetterSize('SB')));
    expect(three!.style.fontSize).toBe(px(monogramLetterSize('PAB')));
    expect(monogramLetterSize('PAB')).toBeLessThan(monogramLetterSize('SB'));
  });
});
