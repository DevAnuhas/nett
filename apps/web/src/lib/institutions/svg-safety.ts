/**
 * Why an SVG logo may not ship (UI run 5): anything that can run, load or embed something, or a
 * file that cannot scale into its tile. Text checks, deliberately coarse: a false alarm only
 * rejects a logo (the monogram tile shows instead), a miss could ship a script.
 *
 * Logos also render through <img>, which never runs scripts or loads external resources; this is
 * the second lock. apps/web/scripts/logos.ts runs it on every import, and institutions-assets.test.ts
 * runs it on every committed file. Pure.
 */

/** A tile logo is a few kilobytes; anything far bigger is a raster in disguise or an unoptimised export. */
export const MAX_SVG_BYTES = 32 * 1024;

const CHECKS: readonly (readonly [RegExp, string])[] = [
  [/<script\b/iu, 'script element'],
  [/<foreignObject\b/iu, 'foreignObject element (embedded HTML)'],
  [/\son[a-z]+\s*=/iu, 'event handler attribute'],
  [/javascript:/iu, 'javascript URL'],
  // href / xlink:href may only point inside the file (#id).
  [/\bhref\s*=\s*(?:"\s*(?!#)|'\s*(?!#)|(?!["'#]))/iu, 'external reference (href)'],
  // url(...) may only point inside the file: fill="url(#g)".
  [/url\(\s*(?:"\s*(?!#)|'\s*(?!#)|(?!["'#\s]))/iu, 'external reference (url)'],
  [/@import\b/iu, 'style import'],
  [/<image\b/iu, 'image element (embedded raster)'],
  [/<!ENTITY\b/iu, 'entity declaration'],
  [/<(?:iframe|embed|object|audio|video|canvas)\b/iu, 'embedded document or media'],
  [/<(?:set|animate|animateMotion|animateTransform)\b/iu, 'animation element'],
];

export function svgProblems(text: string): string[] {
  if (!/<svg\b/iu.test(text)) return ['not an SVG document'];
  const problems = CHECKS.filter(([pattern]) => pattern.test(text)).map(([, problem]) => problem);
  const root = /<svg\b[^>]*>/iu.exec(text)?.[0] ?? '';
  if (!/\bviewBox\s*=/u.test(root)) problems.push('no viewBox: it cannot scale into the tile');
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_SVG_BYTES) {
    problems.push(`${Math.ceil(bytes / 1024)} KB: over the ${MAX_SVG_BYTES / 1024} KB a tile logo needs`);
  }
  return problems;
}
