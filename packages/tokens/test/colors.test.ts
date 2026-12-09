import { describe, expect, it } from 'vitest';
import { CATEGORY_COLORS, COLOR_ROLES, ON_CATEGORY, SLAB, THEMES, color } from '../src/colors.ts';
import type { Theme } from '../src/colors.ts';
import { contrastRatio, mix } from '../src/contrast.ts';

/** WCAG AA for text, the floor tokens.md holds every pair to. */
const AA = 4.5;

/** A ratio as tokens.md prints it: one decimal place. */
function measured(ratio: number): number {
  return Math.round(ratio * 10) / 10;
}

const HEX = /^#[0-9A-F]{6}$/u;

describe('colour roles', () => {
  it("pins the owner's eight Deep forest dark values exactly", () => {
    expect({
      page: COLOR_ROLES.page.dark,
      card: COLOR_ROLES.card.dark,
      raised: COLOR_ROLES.raised.dark,
      border: COLOR_ROLES.line.dark,
      text: COLOR_ROLES.text.dark,
      muted: COLOR_ROLES.muted.dark,
      mint: COLOR_ROLES.actionFill.dark,
      onMint: COLOR_ROLES.onAction.dark,
    }).toStrictEqual({
      page: '#070C0A',
      card: '#0E1512',
      raised: '#141D19',
      border: '#1E2923',
      text: '#E8EFEA',
      muted: '#A9B6AE',
      mint: '#86E3A8',
      onMint: '#06130C',
    });
  });

  it('holds every role of tokens.md, light and dark', () => {
    expect(COLOR_ROLES).toStrictEqual({
      page: { light: '#F4F7F5', dark: '#070C0A' },
      card: { light: '#FFFFFF', dark: '#0E1512' },
      raised: { light: '#EAF0EC', dark: '#141D19' },
      line: { light: '#D9E2DC', dark: '#1E2923' },
      text: { light: '#0E1A14', dark: '#E8EFEA' },
      muted: { light: '#4A5850', dark: '#A9B6AE' },
      accentText: { light: '#187A42', dark: '#86E3A8' },
      actionFill: { light: '#86E3A8', dark: '#86E3A8' },
      onAction: { light: '#06130C', dark: '#06130C' },
      moneyIn: { light: '#187A42', dark: '#86E3A8' },
      attention: { light: '#8A5300', dark: '#E9B860' },
      warning: { light: '#7A5600', dark: '#F0C45C' },
    });
  });

  it('keeps mint as the action fill in both themes, with one ink on it', () => {
    expect([COLOR_ROLES.actionFill.light, COLOR_ROLES.onAction.light]).toStrictEqual([
      COLOR_ROLES.actionFill.dark,
      COLOR_ROLES.onAction.dark,
    ]);
  });

  it('writes every value as #RRGGBB', () => {
    const values = [
      ...Object.values(COLOR_ROLES).flatMap((role) => [role.light, role.dark]),
      ...Object.values(CATEGORY_COLORS).flatMap((category) => [category.light, category.dark]),
      ON_CATEGORY.light,
      ON_CATEGORY.dark,
      SLAB.groundTop,
      SLAB.groundBottom,
      SLAB.text,
      SLAB.muted,
      SLAB.heroFigure,
    ];
    expect(values.filter((value) => !HEX.test(value))).toStrictEqual([]);
  });

  it('reads a role in a theme', () => {
    expect([color('page', 'light'), color('page', 'dark')]).toStrictEqual(['#F4F7F5', '#070C0A']);
  });
});

type Role = keyof typeof COLOR_ROLES;

/** Foreground role on background role in a theme, and the ratio tokens.md states for it. */
interface StatedPair {
  name: string;
  fg: Role;
  bg: Role;
  theme: Theme;
  stated: number;
}

const PAIRS: readonly StatedPair[] = [
  { name: 'Text on page', fg: 'text', bg: 'page', theme: 'light', stated: 16.5 },
  { name: 'Text on page', fg: 'text', bg: 'page', theme: 'dark', stated: 16.9 },
  { name: 'Muted on page', fg: 'muted', bg: 'page', theme: 'light', stated: 6.9 },
  { name: 'Muted on page', fg: 'muted', bg: 'page', theme: 'dark', stated: 9.4 },
  { name: 'Muted on raised', fg: 'muted', bg: 'raised', theme: 'light', stated: 6.5 },
  { name: 'Muted on raised', fg: 'muted', bg: 'raised', theme: 'dark', stated: 8.2 },
  { name: 'Accent text on page', fg: 'accentText', bg: 'page', theme: 'light', stated: 5 },
  { name: 'Accent text on page', fg: 'accentText', bg: 'page', theme: 'dark', stated: 12.7 },
  { name: 'Accent text on raised', fg: 'accentText', bg: 'raised', theme: 'light', stated: 4.7 },
  { name: 'Ink on the action fill', fg: 'onAction', bg: 'actionFill', theme: 'light', stated: 12.3 },
  { name: 'Ink on the action fill', fg: 'onAction', bg: 'actionFill', theme: 'dark', stated: 12.3 },
  { name: 'Money in on card', fg: 'moneyIn', bg: 'card', theme: 'light', stated: 5.4 },
  { name: 'Attention on card', fg: 'attention', bg: 'card', theme: 'light', stated: 6.3 },
  { name: 'Warning on card', fg: 'warning', bg: 'card', theme: 'dark', stated: 11.2 },
];

const TEXT_ROLES: readonly Role[] = ['text', 'muted', 'accentText', 'moneyIn', 'attention', 'warning'];
const GROUNDS: readonly Role[] = ['page', 'card', 'raised'];

/** Every text role on every ground that falls under AA in a theme, as "role on ground: ratio". */
function underAa(theme: Theme): string[] {
  return TEXT_ROLES.flatMap((fg) =>
    GROUNDS.map((bg) => ({ fg, bg, ratio: contrastRatio(color(fg, theme), color(bg, theme)) })),
  )
    .filter(({ ratio }) => ratio < AA)
    .map(({ fg, bg, ratio }) => `${fg} on ${bg}: ${ratio.toFixed(2)}`);
}

describe('contrast, as tokens.md measures it', () => {
  it.each(PAIRS)('$name ($fg on $bg, $theme) measures $stated and meets AA', ({ fg, bg, theme, stated }) => {
    const ratio = contrastRatio(color(fg, theme), color(bg, theme));
    expect([measured(ratio), ratio >= AA]).toStrictEqual([stated, true]);
  });

  /**
   * The table gives one theme for some pairs. The other theme is held to AA too, so a later change
   * to a value cannot slip under it unseen.
   */
  it.each(THEMES)('every text role meets AA on page, card and raised, in %s', (theme) => {
    expect(underAa(theme)).toStrictEqual([]);
  });

  it('never lets mint be text on white: 1.5, far under any minimum', () => {
    expect(measured(contrastRatio(COLOR_ROLES.actionFill.light, '#FFFFFF'))).toBe(1.5);
  });
});

/** The glow's hottest point: the main glow at full strength over the top of the ground. */
function hottest(alpha: number = SLAB.glowMain.alpha): string {
  return mix(SLAB.glowMain.color, SLAB.groundTop, alpha);
}

describe('the slab', () => {
  it('holds the values of tokens.md, the same in both themes', () => {
    expect(SLAB).toStrictEqual({
      groundTop: '#0C1612',
      groundBottom: '#070C0A',
      glowMain: { color: '#86E3A8', alpha: 0.24 },
      glowGlint: { color: '#C9F26A', alpha: 0.2 },
      glowFloor: { color: '#86E3A8', alpha: 0.1 },
      text: '#E8EFEA',
      muted: '#A9B6AE',
      heroFigure: '#F4FAF6',
      heroHalo: { blur: 34, color: '#86E3A8', alpha: 0.45 },
      fill: { color: '#FFFFFF', alpha: 0.07 },
      fillStrong: { color: '#FFFFFF', alpha: 0.14 },
    });
  });

  it('ends on the dark page colour, so the slab meets a dark sheet without a seam', () => {
    expect(SLAB.groundBottom).toBe(COLOR_ROLES.page.dark);
  });

  it('keeps muted text over the hottest point of the glow at 4.9, above AA', () => {
    const ratio = contrastRatio(SLAB.muted, hottest());
    expect([measured(ratio), ratio >= AA]).toStrictEqual([4.9, true]);
  });

  it('keeps text over the hottest point of the glow above AA', () => {
    const ratio = contrastRatio(SLAB.text, hottest());
    expect([measured(ratio), ratio >= AA]).toStrictEqual([8.8, true]);
  });

  it('is why the main glow is 24%: at 30% muted text over its centre falls to 4.0', () => {
    expect(measured(contrastRatio(SLAB.muted, hottest(0.3)))).toBe(4);
  });

  it.each([SLAB.groundTop, SLAB.groundBottom])(
    'keeps text, muted text and the hero figure AA on %s',
    (ground) => {
      const ratios = [SLAB.text, SLAB.muted, SLAB.heroFigure].map((fg) => contrastRatio(fg, ground));
      expect(ratios.filter((ratio) => ratio < AA)).toStrictEqual([]);
    },
  );

  it('uses lime nowhere but the glint', () => {
    const lime = SLAB.glowGlint.color;
    const elsewhere = [
      ...Object.values(COLOR_ROLES).flatMap((role) => [role.light, role.dark]),
      ...Object.values(CATEGORY_COLORS).flatMap((category) => [category.light, category.dark]),
      SLAB.glowMain.color,
      SLAB.glowFloor.color,
      SLAB.heroHalo.color,
    ];
    expect(elsewhere).not.toContain(lime);
  });
});

describe('category colours', () => {
  it('holds the eight of tokens.md, in its order', () => {
    expect(CATEGORY_COLORS).toStrictEqual({
      violet: { light: '#6C4DF0', dark: '#B3A1FF' },
      blue: { light: '#1A66E0', dark: '#7DB4FF' },
      teal: { light: '#0A7D72', dark: '#5AD8C6' },
      green: { light: '#147C3F', dark: '#86E3A8' },
      amber: { light: '#9A6700', dark: '#F0C45C' },
      orange: { light: '#C24A06', dark: '#FFA36B' },
      pink: { light: '#C92E77', dark: '#FF8FBD' },
      slate: { light: '#5E6B64', dark: '#A9B6AE' },
    });
    expect(Object.keys(CATEGORY_COLORS)).toStrictEqual([
      'violet',
      'blue',
      'teal',
      'green',
      'amber',
      'orange',
      'pink',
      'slate',
    ]);
  });

  it('puts a white icon on the light colours and an ink one on the dark', () => {
    expect(ON_CATEGORY).toStrictEqual({ light: '#FFFFFF', dark: COLOR_ROLES.onAction.dark });
  });

  const STATED: readonly (readonly [keyof typeof CATEGORY_COLORS, number, number])[] = [
    ['violet', 5.3, 8.6],
    ['blue', 5.2, 8.9],
    ['teal', 5, 10.9],
    ['green', 5.3, 12.3],
    ['amber', 4.9, 11.5],
    ['orange', 4.9, 9.7],
    ['pink', 5.1, 9],
    ['slate', 5.6, 9],
  ];

  it.each(STATED)('%s: white on light measures %d, ink on dark %d, both AA', (name, light, dark) => {
    const onLight = contrastRatio(ON_CATEGORY.light, CATEGORY_COLORS[name].light);
    const onDark = contrastRatio(ON_CATEGORY.dark, CATEGORY_COLORS[name].dark);
    expect([measured(onLight), measured(onDark), onLight >= AA, onDark >= AA]).toStrictEqual([
      light,
      dark,
      true,
      true,
    ]);
  });
});
