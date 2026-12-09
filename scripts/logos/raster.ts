/**
 * What a downloaded raster logo becomes (D-050, D-130): the rules of scripts/logos/import.ts, with
 * the converter (sips on a Mac) passed in, so they run and are tested anywhere.
 *
 * Refused unless it is a PNG, JPEG or WebP, square and at least 180 px (logoRasterSide); then
 * scaled to its own side capped at 256 px. The converter keeps the source's metadata (EXIF, XMP),
 * so only the picture chunks are kept, then the result is refused if pngProblems finds anything
 * else. Never cropped, padded or blurred.
 */
import {
  logoRasterSide,
  pngProblems,
  pngSize,
  stripPngMetadata,
} from '../../apps/web/src/lib/institutions/png-safety.ts';

/** Turns a download into PNGs: sips in import.ts, a stand-in in tests. */
export interface RasterConverter {
  /** The source as a PNG at its own size. */
  toPng: (source: Uint8Array) => Promise<Uint8Array>;
  /** A PNG scaled so its side is `side` px. */
  scale: (png: Uint8Array, side: number) => Promise<Uint8Array>;
}

/** First bytes (decimal) of the raster formats accepted; anything else is refused unconverted. */
const MAGIC: readonly (readonly [string, readonly number[]])[] = [
  ['png', [137, 80, 78, 71]], // \x89 P N G
  ['jpeg', [255, 216, 255]],
  ['webp', [82, 73, 70, 70]], // R I F F
];

function rasterKind(bytes: Uint8Array): string | null {
  return MAGIC.find(([, magic]) => magic.every((b, i) => bytes[i] === b))?.[0] ?? null;
}

/** The PNG to store for a downloaded raster; throws, saying why, when it is refused. */
export async function rasterLogo(source: Uint8Array, convert: RasterConverter): Promise<Uint8Array> {
  if (rasterKind(source) === null) throw new Error('not a PNG, JPEG or WebP file');
  const full = await convert.toPng(source);
  const size = pngSize(full);
  if (size === null) throw new Error('the converter did not make a PNG of it');
  const target = logoRasterSide(size.width, size.height);
  if ('problem' in target) throw new Error(target.problem);
  const picture = stripPngMetadata(await convert.scale(full, target.side));
  const problems = pngProblems(picture);
  if (problems.length > 0) throw new Error(problems.join('; '));
  return picture;
}
