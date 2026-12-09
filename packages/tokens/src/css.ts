/**
 * The tokens as CSS custom properties. An app writes `tokensCss()` to a stylesheet it imports, or
 * builds its own blocks from `themeDeclarations` and `staticDeclarations` (the web app follows a
 * data-theme attribute; the website follows the system).
 *
 * Fonts are the app's to load. The type roles point at two variables it must define:
 * `--nett-font-outfit` and `--nett-font-text` (with next/font, each font's `variable`).
 */
import { CATEGORY_COLORS, COLOR_ROLES, ON_CATEGORY, SLAB } from './colors.ts';
import type { Theme, TranslucentColor } from './colors.ts';
import { rgbChannels } from './contrast.ts';
import { MOTION } from './motion.ts';
import { MARK_TILE, RADII, SPACING } from './shape.ts';
import { TYPE_ROLES } from './type.ts';
import type { TypeRole } from './type.ts';

/** One custom property: its name and its value. */
export type Declaration = readonly [name: string, value: string];

function kebab(camel: string): string {
  return camel.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
}

/** The custom property of a token: `accentText` is `--nett-accent-text`. */
export function cssName(token: string): string {
  return `--nett-${kebab(token)}`;
}

function hex(value: string): string {
  return value.toLowerCase();
}

/** A colour at an opacity, in CSS's space-separated form: `rgb(134 227 168 / 0.24)`. */
export function rgba({ color, alpha }: TranslucentColor): string {
  const [r, g, b] = rgbChannels(color);
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}

function px(value: number): string {
  return `${value}px`;
}

/** A share as a whole percentage: 0.22 is "22%". */
function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** The colours that differ between themes: every role, each category, and the icon on a category. */
export function themeDeclarations(theme: Theme): readonly Declaration[] {
  return [
    ...Object.entries(COLOR_ROLES).map(([role, value]): Declaration => [cssName(role), hex(value[theme])]),
    ...Object.entries(CATEGORY_COLORS).map(([name, value]): Declaration => [
      cssName(`category-${name}`),
      hex(value[theme]),
    ]),
    [cssName('onCategory'), hex(ON_CATEGORY[theme])],
  ];
}

function slabDeclarations(): readonly Declaration[] {
  const { heroHalo } = SLAB;
  return [
    [cssName('slabTop'), hex(SLAB.groundTop)],
    [cssName('slabBottom'), hex(SLAB.groundBottom)],
    [cssName('slabGlowMain'), rgba(SLAB.glowMain)],
    [cssName('slabGlowGlint'), rgba(SLAB.glowGlint)],
    [cssName('slabGlowFloor'), rgba(SLAB.glowFloor)],
    [cssName('slabText'), hex(SLAB.text)],
    [cssName('slabMuted'), hex(SLAB.muted)],
    [cssName('slabAttention'), hex(SLAB.attention)],
    [cssName('slabFigure'), hex(SLAB.heroFigure)],
    [cssName('slabFigureHalo'), `0 0 ${px(heroHalo.blur)} ${rgba(heroHalo)}`],
    [cssName('slabFill'), rgba(SLAB.fill)],
    [cssName('slabFillStrong'), rgba(SLAB.fillStrong)],
  ];
}

function typeDeclarations(name: string, role: TypeRole): readonly Declaration[] {
  const prefix = `type-${kebab(name)}`;
  return [
    [cssName(`${prefix}-family`), `var(${cssName(`font-${role.family}`)})`],
    [cssName(`${prefix}-size`), px(role.size)],
    [cssName(`${prefix}-weight`), String(role.weight)],
    [cssName(`${prefix}-tracking`), role.tracking === undefined ? '0' : `${role.tracking}em`],
  ];
}

function motionDeclarations(): readonly Declaration[] {
  return Object.entries(MOTION).flatMap(([name, motion]): Declaration[] => {
    const property = cssName(`motion-${kebab(name)}`);
    const duration: Declaration = [property, `${motion.duration}ms`];
    return 'easing' in motion ? [duration, [`${property}-easing`, motion.easing]] : [duration];
  });
}

/** The mark tile, fixed in both themes (D-130): its plate, hairline and ink, and its shares as percentages. */
function tileDeclarations(): readonly Declaration[] {
  return [
    [cssName('tilePlate'), hex(MARK_TILE.plate)],
    [cssName('tileHairline'), hex(MARK_TILE.hairline)],
    [cssName('tileInk'), hex(MARK_TILE.ink)],
    [cssName('tileRadius'), percent(MARK_TILE.cornerRadius)],
    [cssName('tileLogoInset'), percent(MARK_TILE.logoInset)],
    [cssName('tileGlyph'), percent(MARK_TILE.glyph)],
  ];
}

/** Everything that is the same in both themes: the slab, the mark tile, type, radii, spacing and motion. */
export function staticDeclarations(): readonly Declaration[] {
  return [
    ...slabDeclarations(),
    ...tileDeclarations(),
    ...Object.entries(TYPE_ROLES).flatMap(([name, role]) => typeDeclarations(name, role)),
    ...Object.entries(RADII).map(([name, value]): Declaration => [
      cssName(`radius-${kebab(name)}`),
      px(value),
    ]),
    ...Object.entries(SPACING).map(([name, value]): Declaration => [
      cssName(`space-${kebab(name)}`),
      px(value),
    ]),
    ...motionDeclarations(),
  ];
}

function lines(declarations: readonly Declaration[], indent: string): string {
  return declarations.map(([name, value]) => `${indent}${name}: ${value};`).join('\n');
}

/**
 * The whole stylesheet: light by default, dark when the system asks for it
 * (`prefers-color-scheme`). The slab and everything else that does not change with the theme are
 * declared once.
 */
export function tokensCss(): string {
  return [
    '/* Generated from @nett/tokens (packages/tokens/src). Do not edit: change the tokens and regenerate. */',
    '',
    ':root {',
    '  color-scheme: light;',
    '',
    lines(themeDeclarations('light'), '  '),
    '',
    lines(staticDeclarations(), '  '),
    '}',
    '',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    '    color-scheme: dark;',
    '',
    lines(themeDeclarations('dark'), '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
