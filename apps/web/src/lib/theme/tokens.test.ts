// Vitest's CSS pipeline empties .css imports even with ?raw, so the file is read as text.
// oxlint-disable-next-line import/no-nodejs-modules -- see above; tests run in Node
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { contrastRatio, mix } from './contrast';
import { THEME_COLORS } from './theme';

type Palette = Record<string, string>;

/** The --nett-* palette of one theme block of tokens.css, as name → #rrggbb. */
function palette(css: string, theme: 'light' | 'dark'): Palette {
  const start = css.indexOf(`[data-theme='${theme}'] {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/--nett-(?<name>[a-z0-9-]+):\s*(?<hex>#[0-9a-f]{6})\b/giu)].map((m) => [
      m.groups?.name ?? '',
      m.groups?.hex ?? '',
    ]),
  );
}

/** Every ground text can sit on: the page, cards, fills, and the three tints (chips, best guess). */
const GROUNDS = ['canvas', 'surface', 'sunken', 'mint-tint', 'attention-tint', 'warning-tint'] as const;
/** Each accent colour sits on the plain grounds and on its own tint (chips, best guess, warnings). */
const ACCENTS = [
  ['positive', 'mint-tint'],
  ['attention', 'attention-tint'],
  ['warning', 'warning-tint'],
] as const;

/** Text on background, and what WCAG needs (4.5 for text, 3 for control borders). */
const PAIRS: readonly (readonly [string, string, number])[] = [
  ...['text', 'text-2', 'text-3'].flatMap((fg) => GROUNDS.map((bg) => [fg, bg, 4.5] as const)),
  ...ACCENTS.flatMap(([fg, tint]) =>
    ['canvas', 'surface', 'sunken', tint].map((bg) => [fg, bg, 4.5] as const),
  ),
  ['on-mint', 'mint', 4.5],
  ['on-primary', 'primary', 4.5],
  ['toast-text', 'toast-bg', 4.5],
  ['toast-muted', 'toast-bg', 4.5],
  ['inverse-accent', 'toast-bg', 4.5],
  ['line-control', 'surface', 3],
  ['line-control', 'sunken', 3],
];

type Theme = 'light' | 'dark';

/**
 * Translucent pairs as the components paint them: `text-mint-foreground/70` on a chosen answer,
 * the alert's `text-destructive/90` on its card, and the destructive badge's tint
 * (`bg-destructive/10` in light, `/20` in dark) on any ground. Either the foreground at an opacity
 * over a ground, or a foreground over a tint mixed from `tintOf`.
 */
const TRANSLUCENT: readonly { fg: string; alpha: number; bg: string; tintOf?: string; theme?: Theme }[] = [
  { fg: 'on-mint', alpha: 0.7, bg: 'mint' },
  { fg: 'attention', alpha: 0.9, bg: 'surface' },
  ...['canvas', 'surface', 'sunken'].flatMap((bg) => [
    { fg: 'attention', alpha: 0.1, bg, tintOf: 'attention', theme: 'light' as const },
    { fg: 'attention', alpha: 0.2, bg, tintOf: 'attention', theme: 'dark' as const },
  ]),
];

function translucentFailures(p: Palette, theme: Theme): string[] {
  return TRANSLUCENT.filter((pair) => pair.theme === undefined || pair.theme === theme).flatMap(
    ({ fg, alpha, bg, tintOf }) => {
      const a = p[fg];
      const b = p[bg];
      if (a === undefined || b === undefined) return [`${fg} on ${bg}: missing`];
      const faded = tintOf === undefined;
      const ratio = faded
        ? contrastRatio(mix(a, b, alpha), b)
        : contrastRatio(a, mix(p[tintOf] ?? a, b, alpha));
      const name = faded ? `${fg}/${alpha * 100} on ${bg}` : `${fg} on ${tintOf}/${alpha * 100} over ${bg}`;
      return ratio >= 4.5 ? [] : [`${theme} ${name}: ${ratio.toFixed(2)} < 4.5`];
    },
  );
}

/** The owner's "Deep forest" (UI run 6): his eight values, which no contrast fix may move. */
const DEEP_FOREST: Palette = {
  canvas: '#070c0a',
  surface: '#0e1512',
  sunken: '#141d19',
  line: '#1e2923',
  text: '#e8efea',
  'text-2': '#a9b6ae',
  mint: '#86e3a8',
  'on-mint': '#06130c',
};

function failures(p: Palette): string[] {
  return PAIRS.flatMap(([fg, bg, need]) => {
    const a = p[fg];
    const b = p[bg];
    if (a === undefined || b === undefined) return [`${fg} on ${bg}: missing`];
    const ratio = contrastRatio(a, b);
    return ratio >= need ? [] : [`${fg} on ${bg}: ${ratio.toFixed(2)} < ${need}`];
  });
}

describe('tokens.css', () => {
  let light: Palette = {};
  let dark: Palette = {};
  beforeAll(async () => {
    const css = await readFile(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
    light = palette(css, 'light');
    dark = palette(css, 'dark');
  });

  it('meets WCAG AA for every text pair, chip, toast and control border, in light', () => {
    expect(failures(light)).toStrictEqual([]);
  });

  it('meets WCAG AA for every text pair, chip, toast and control border, in dark', () => {
    expect(failures(dark)).toStrictEqual([]);
  });

  it('meets WCAG AA for the translucent pairs the components paint, in both themes', () => {
    expect([...translucentFailures(light, 'light'), ...translucentFailures(dark, 'dark')]).toStrictEqual([]);
  });

  it("is the owner's Deep forest in dark: his eight values, and the primary, toast and raised that use them", () => {
    const pinned = Object.fromEntries(Object.keys(DEEP_FOREST).map((name) => [name, dark[name]]));
    expect(pinned).toStrictEqual(DEEP_FOREST);
    expect([dark.primary, dark['on-primary'], dark['inverse-accent']]).toStrictEqual([
      DEEP_FOREST.mint,
      DEEP_FOREST['on-mint'],
      DEEP_FOREST.mint,
    ]);
    expect([dark['toast-bg'], dark['toast-text'], dark['toast-muted']]).toStrictEqual([
      DEEP_FOREST.sunken,
      DEEP_FOREST.text,
      DEEP_FOREST['text-2'],
    ]);
  });

  it('keeps the browser chrome colour on each theme’s page colour', () => {
    expect([light.canvas, dark.canvas]).toStrictEqual([THEME_COLORS.light, THEME_COLORS.dark]);
  });

  it('measures contrast as WCAG does', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('mixes a colour at an opacity over another as the browser paints it', () => {
    expect(mix('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mix('#86e3a8', '#070c0a', 1)).toBe('#86e3a8');
    expect(mix('#86e3a8', '#070c0a', 0)).toBe('#070c0a');
  });
});
