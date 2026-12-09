import { describe, expect, it } from 'vitest';
import { CATEGORY_COLORS, COLOR_ROLES, SLAB } from '../src/colors.ts';
import type { Theme } from '../src/colors.ts';
import { cssName, rgba, staticDeclarations, themeDeclarations, tokensCss } from '../src/css.ts';
import type { Declaration } from '../src/css.ts';

/** The value of a custom property in a block of declarations. */
function valueOf(declarations: readonly Declaration[], name: string): string | undefined {
  return declarations.find(([key]) => key === name)?.[1];
}

/** The body of the first rule that follows `marker` in the stylesheet. */
function ruleAfter(css: string, marker: string): string {
  const start = css.indexOf(marker);
  if (start === -1) return '';
  const open = css.indexOf('{', start + marker.length - 1);
  return css.slice(open + 1, css.indexOf('}', open));
}

/** The custom properties a block declares, in order. */
function namesIn(block: string): string[] {
  return [...block.matchAll(/(?<name>--nett-[a-z0-9-]+):/gu)].map((match) => match.groups?.name ?? '');
}

/** What a theme should declare: every colour role and category, lowercase. */
function expectedThemeColours(theme: Theme): Declaration[] {
  return [
    ...Object.entries(COLOR_ROLES).map(([role, value]): Declaration => [
      cssName(role),
      value[theme].toLowerCase(),
    ]),
    ...Object.entries(CATEGORY_COLORS).map(([name, value]): Declaration => [
      `--nett-category-${name}`,
      value[theme].toLowerCase(),
    ]),
  ];
}

const DARK_BLOCK = '@media (prefers-color-scheme: dark) {\n  :root {';

describe('css names', () => {
  it.each([
    ['page', '--nett-page'],
    ['accentText', '--nett-accent-text'],
    ['onAction', '--nett-on-action'],
    ['moneyIn', '--nett-money-in'],
  ])('names %s %s', (role, name) => {
    expect(cssName(role)).toBe(name);
  });

  it('writes a colour at an opacity the way CSS reads it', () => {
    expect(rgba({ color: '#86E3A8', alpha: 0.24 })).toBe('rgb(134 227 168 / 0.24)');
    expect(rgba({ color: '#FFFFFF', alpha: 0.07 })).toBe('rgb(255 255 255 / 0.07)');
  });
});

describe('themeDeclarations', () => {
  it.each(['light', 'dark'] as const)('gives every colour role and category its %s value', (theme) => {
    const declarations = themeDeclarations(theme);
    const wrong = expectedThemeColours(theme).filter(
      ([name, value]) => valueOf(declarations, name) !== value,
    );
    expect(wrong).toStrictEqual([]);
  });

  it('sets the icon colour on a category circle: white in light, ink in dark', () => {
    expect([
      valueOf(themeDeclarations('light'), '--nett-on-category'),
      valueOf(themeDeclarations('dark'), '--nett-on-category'),
    ]).toStrictEqual(['#ffffff', '#06130c']);
  });

  it('declares each name once', () => {
    const names = themeDeclarations('dark').map(([name]) => name);
    expect(names).toHaveLength(new Set(names).size);
  });
});

describe('staticDeclarations', () => {
  it('carries the slab, which is the same in both themes', () => {
    const declarations = staticDeclarations();
    expect({
      top: valueOf(declarations, '--nett-slab-top'),
      bottom: valueOf(declarations, '--nett-slab-bottom'),
      main: valueOf(declarations, '--nett-slab-glow-main'),
      glint: valueOf(declarations, '--nett-slab-glow-glint'),
      floor: valueOf(declarations, '--nett-slab-glow-floor'),
      text: valueOf(declarations, '--nett-slab-text'),
      muted: valueOf(declarations, '--nett-slab-muted'),
      attention: valueOf(declarations, '--nett-slab-attention'),
      figure: valueOf(declarations, '--nett-slab-figure'),
      halo: valueOf(declarations, '--nett-slab-figure-halo'),
      fill: valueOf(declarations, '--nett-slab-fill'),
      fillStrong: valueOf(declarations, '--nett-slab-fill-strong'),
    }).toStrictEqual({
      top: SLAB.groundTop.toLowerCase(),
      bottom: SLAB.groundBottom.toLowerCase(),
      main: 'rgb(134 227 168 / 0.24)',
      glint: 'rgb(201 242 106 / 0.2)',
      floor: 'rgb(134 227 168 / 0.1)',
      text: '#e8efea',
      muted: '#a9b6ae',
      attention: '#f0c45c',
      figure: '#f4faf6',
      halo: '0 0 34px rgb(134 227 168 / 0.45)',
      fill: 'rgb(255 255 255 / 0.07)',
      fillStrong: 'rgb(255 255 255 / 0.14)',
    });
  });

  it('carries radii, spacing and motion in CSS units', () => {
    const declarations = staticDeclarations();
    expect({
      pill: valueOf(declarations, '--nett-radius-pill'),
      card: valueOf(declarations, '--nett-radius-card'),
      sheet: valueOf(declarations, '--nett-radius-sheet'),
      bankTile: valueOf(declarations, '--nett-radius-bank-tile'),
      edge: valueOf(declarations, '--nett-space-screen-edge'),
      tapTarget: valueOf(declarations, '--nett-space-min-tap-target'),
      tap: valueOf(declarations, '--nett-motion-tap'),
      roll: valueOf(declarations, '--nett-motion-hero-roll'),
      breathe: valueOf(declarations, '--nett-motion-glow-breathe'),
    }).toStrictEqual({
      pill: '9999px',
      card: '24px',
      sheet: '28px',
      bankTile: '20px',
      edge: '16px',
      tapTarget: '44px',
      tap: '120ms',
      roll: '400ms',
      breathe: '900ms',
    });
  });

  it('carries each type role as family, size, weight and tracking', () => {
    const declarations = staticDeclarations();
    expect({
      family: valueOf(declarations, '--nett-type-hero-figure-family'),
      size: valueOf(declarations, '--nett-type-hero-figure-size'),
      weight: valueOf(declarations, '--nett-type-hero-figure-weight'),
      tracking: valueOf(declarations, '--nett-type-hero-figure-tracking'),
      titleTracking: valueOf(declarations, '--nett-type-screen-title-tracking'),
      headingFamily: valueOf(declarations, '--nett-type-section-heading-family'),
      headingSize: valueOf(declarations, '--nett-type-section-heading-size'),
      plainTracking: valueOf(declarations, '--nett-type-section-heading-tracking'),
    }).toStrictEqual({
      family: 'var(--nett-font-outfit)',
      size: '68px',
      weight: '300',
      tracking: '-0.03em',
      titleTracking: '-0.02em',
      headingFamily: 'var(--nett-font-text)',
      headingSize: '15px',
      plainTracking: '0',
    });
  });

  it('carries the mark tile, fixed in both themes: its plate, hairline, ink and shares', () => {
    const declarations = staticDeclarations();
    expect({
      plate: valueOf(declarations, '--nett-tile-plate'),
      hairline: valueOf(declarations, '--nett-tile-hairline'),
      ink: valueOf(declarations, '--nett-tile-ink'),
      radius: valueOf(declarations, '--nett-tile-radius'),
      inset: valueOf(declarations, '--nett-tile-logo-inset'),
      glyph: valueOf(declarations, '--nett-tile-glyph'),
    }).toStrictEqual({
      plate: '#ffffff',
      hairline: '#d9e2dc',
      ink: '#0e1a14',
      radius: '22%',
      inset: '12%',
      glyph: '50%',
    });
  });

  it('holds no theme colour role, so nothing here can differ between themes', () => {
    const themed = new Set(themeDeclarations('light').map(([name]) => name));
    expect(staticDeclarations().filter(([name]) => themed.has(name))).toStrictEqual([]);
  });
});

describe('tokensCss', () => {
  const css = tokensCss();

  it('is light by default and dark when the system asks for it', () => {
    const light = ruleAfter(css, ':root {');
    const dark = ruleAfter(css, DARK_BLOCK);
    expect({
      lightScheme: light.includes('color-scheme: light;'),
      lightPage: light.includes('--nett-page: #f4f7f5;'),
      darkScheme: dark.includes('color-scheme: dark;'),
      darkPage: dark.includes('--nett-page: #070c0a;'),
    }).toStrictEqual({ lightScheme: true, lightPage: true, darkScheme: true, darkPage: true });
  });

  it('declares the slab once, outside the dark block: it is dark in both themes', () => {
    const dark = ruleAfter(css, DARK_BLOCK);
    expect([css.split('--nett-slab-top:').length - 1, dark.includes('--nett-slab')]).toStrictEqual([
      1,
      false,
    ]);
  });

  it('declares exactly the same names for dark as for light', () => {
    const themed = new Set(themeDeclarations('light').map(([name]) => name));
    const light = namesIn(ruleAfter(css, ':root {')).filter((name) => themed.has(name));
    expect(namesIn(ruleAfter(css, DARK_BLOCK))).toStrictEqual(light);
  });

  it('says it is generated, and from where', () => {
    expect(css.startsWith('/* Generated from @nett/tokens')).toBe(true);
  });

  it('is the same text every time, ending in one newline', () => {
    expect([tokensCss() === css, css.endsWith('}\n'), css.endsWith('\n\n')]).toStrictEqual([
      true,
      true,
      false,
    ]);
  });

  it('writes no uppercase hex and no value without a semicolon', () => {
    const lines = css.split('\n').filter((line) => line.trimStart().startsWith('--'));
    expect({
      upper: lines.filter((line) => /#[0-9a-f]*[A-F]/u.test(line)),
      open: lines.filter((line) => !line.endsWith(';')),
    }).toStrictEqual({ upper: [], open: [] });
  });
});
