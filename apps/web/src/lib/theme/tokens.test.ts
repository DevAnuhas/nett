// Vitest's CSS pipeline empties .css imports even with ?raw, so the file is read as text.
// oxlint-disable-next-line import/no-nodejs-modules -- see above; tests run in Node
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { contrastRatio } from './contrast';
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

  it('keeps the browser chrome colour on each theme’s page colour', () => {
    expect([light.canvas, dark.canvas]).toStrictEqual([THEME_COLORS.light, THEME_COLORS.dark]);
  });

  it('measures contrast as WCAG does', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});
