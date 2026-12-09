/**
 * WCAG 2 contrast between two #rrggbb colours (1 to 21), and one colour at an opacity over another.
 * Pure. The tests of every app hold their pairs to tokens.md's floor with these.
 */

interface Channels {
  r: number;
  g: number;
  b: number;
}

const RRGGBB = /^#(?<r>[0-9a-f]{2})(?<g>[0-9a-f]{2})(?<b>[0-9a-f]{2})$/iu;

function channels(hex: string): Channels {
  const groups = RRGGBB.exec(hex)?.groups;
  if (groups?.r === undefined || groups.g === undefined || groups.b === undefined) {
    throw new Error(`not a #rrggbb colour: ${hex}`);
  }
  return {
    r: Number.parseInt(groups.r, 16),
    g: Number.parseInt(groups.g, 16),
    b: Number.parseInt(groups.b, 16),
  };
}

/** The red, green and blue of a #rrggbb colour, each 0 to 255. */
export function rgbChannels(hex: string): readonly [number, number, number] {
  const { r, g, b } = channels(hex);
  return [r, g, b];
}

/** sRGB channel to linear light (WCAG 2's formula and threshold). */
function linear(value: number): number {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const { r, g, b } = channels(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2 contrast ratio of two colours, whichever is named first. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mixChannel(top: number, bottom: number, alpha: number): string {
  return Math.round(alpha * top + (1 - alpha) * bottom)
    .toString(16)
    .padStart(2, '0');
}

/** `top` at `alpha` opacity over `bottom`, as the browser paints it. Lowercase #rrggbb. */
export function mix(top: string, bottom: string, alpha: number): string {
  if (!(alpha >= 0 && alpha <= 1)) throw new Error(`opacity must be between 0 and 1: ${alpha}`);
  const a = channels(top);
  const b = channels(bottom);
  return `#${mixChannel(a.r, b.r, alpha)}${mixChannel(a.g, b.g, alpha)}${mixChannel(a.b, b.b, alpha)}`;
}
