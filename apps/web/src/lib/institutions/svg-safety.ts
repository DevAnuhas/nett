/**
 * Why an SVG logo may not ship (UI run 5): anything that can run, load or embed something, or a
 * file that cannot scale into its tile. Text checks, deliberately coarse: a false alarm only
 * rejects a logo (the monogram tile shows instead), a miss could ship a script.
 *
 * Logos also render through <img>, which never runs scripts or loads external resources; this is
 * the second lock. It is the only lock when someone opens a logo's URL on its own: the file is
 * served from the app's origin. scripts/logos/import.ts runs it on every import, and
 * lib/institutions/assets.test.ts on every committed file. Pure.
 */

/** A tile logo is a few kilobytes; anything far bigger is a raster in disguise or an unoptimised export. */
export const MAX_SVG_BYTES = 32 * 1024;

/**
 * An element by local name, with or without a namespace prefix: XML lets any prefix name the SVG
 * namespace, so <x:script xmlns:x="http://www.w3.org/2000/svg"> is a script too.
 */
function element(names: string): RegExp {
  return new RegExp(`<(?:[\\w.-]+:)?(?:${names})\\b`, 'iu');
}

const CHECKS: readonly (readonly [RegExp, string])[] = [
  [element('script'), 'script element'],
  [element('foreignObject'), 'foreignObject element (embedded HTML)'],
  [/http:\/\/www\.w3\.org\/1999\/xhtml/iu, 'XHTML namespace (embedded HTML)'],
  [/\son[a-z]+\s*=/iu, 'event handler attribute'],
  [/javascript:/iu, 'javascript URL'],
  // href / xlink:href may only point inside the file (#id).
  [/\bhref\s*=\s*(?:"\s*(?!#)|'\s*(?!#)|(?!["'#]))/iu, 'external reference (href)'],
  // url(...) may only point inside the file: fill="url(#g)".
  [/url\(\s*(?:"\s*(?!#)|'\s*(?!#)|(?!["'#\s]))/iu, 'external reference (url)'],
  [/@import\b/iu, 'style import'],
  [element('image'), 'image element (embedded raster)'],
  [/<!ENTITY\b/iu, 'entity declaration'],
  [element('iframe|embed|object|audio|video|canvas'), 'embedded document or media'],
  [element('set|animate|animateMotion|animateTransform'), 'animation element'],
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
