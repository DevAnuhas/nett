/** WCAG 2 contrast between two #rrggbb colours (1 to 21). Pure. */

/** sRGB channel to linear light (WCAG 2's formula and threshold). */
function channel(value: number): number {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function part(hex: string | undefined): number {
  return channel(Number.parseInt(hex ?? '0', 16));
}

function channels(hex: string): { r: string; g: string; b: string } {
  const g = /^#(?<r>[0-9a-f]{2})(?<g>[0-9a-f]{2})(?<b>[0-9a-f]{2})$/iu.exec(hex)?.groups;
  if (g?.r === undefined || g.g === undefined || g.b === undefined) {
    throw new Error(`not a #rrggbb colour: ${hex}`);
  }
  return { r: g.r, g: g.g, b: g.b };
}

function luminance(hex: string): number {
  const { r, g, b } = channels(hex);
  return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
}

function mixChannel(top: string, bottom: string, alpha: number): string {
  const value = Math.round(alpha * Number.parseInt(top, 16) + (1 - alpha) * Number.parseInt(bottom, 16));
  return value.toString(16).padStart(2, '0');
}

/** `top` at `alpha` opacity over `bottom`, as the browser paints Tailwind's `text-x/70` or `bg-x/20`. */
export function mix(top: string, bottom: string, alpha: number): string {
  const a = channels(top);
  const b = channels(bottom);
  return `#${mixChannel(a.r, b.r, alpha)}${mixChannel(a.g, b.g, alpha)}${mixChannel(a.b, b.b, alpha)}`;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
