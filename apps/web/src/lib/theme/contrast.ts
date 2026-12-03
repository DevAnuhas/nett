/** WCAG 2 contrast between two #rrggbb colours (1 to 21). Pure. */

/** sRGB channel to linear light (WCAG 2's formula and threshold). */
function channel(value: number): number {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function part(hex: string | undefined): number {
  return channel(Number.parseInt(hex ?? '0', 16));
}

function luminance(hex: string): number {
  const g = /^#(?<r>[0-9a-f]{2})(?<g>[0-9a-f]{2})(?<b>[0-9a-f]{2})$/iu.exec(hex)?.groups;
  if (g === undefined) throw new Error(`not a #rrggbb colour: ${hex}`);
  return 0.2126 * part(g.r) + 0.7152 * part(g.g) + 0.0722 * part(g.b);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
