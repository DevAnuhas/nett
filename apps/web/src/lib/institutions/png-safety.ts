/**
 * Why a raster logo may not ship (UI run 5): a PNG must be its picture and nothing else. Metadata
 * chunks (eXIf, iTXt, tEXt, zTXt, iCCP, anything unknown) can carry editing history, XMP or any
 * payload; bytes after the end of the picture make a file that is two things at once. Structure
 * checks only: a PNG that passes may still be corrupt (it then shows broken, never anything else).
 *
 * scripts/logos/import.ts strips the metadata (stripPngMetadata) and runs this on every raster it
 * writes; lib/institutions/assets.test.ts runs it on every committed PNG. Pure.
 */

/**
 * The raster cap (D-130): the iPhone draws a 32 pt tile at 3x (96 px) and the web a 40 px tile at
 * up to 3x (120 px), so 256 px covers both with room for Dynamic Type.
 */
export const MAX_PNG_PX = 256;
/** A mark smaller than this is not sharp at 3x: it gets an SVG or a monogram instead. */
export const MIN_PNG_PX = 180;
/** A 256 px icon is tens of kilobytes; more is something else riding along. */
export const MAX_PNG_BYTES = 128 * 1024;

const SIGNATURE: readonly number[] = [137, 80, 78, 71, 13, 10, 26, 10];

/** The picture, its palette and transparency, and how to show its colours. */
const PICTURE_CHUNKS: ReadonlySet<string> = new Set([
  'IHDR',
  'PLTE',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'pHYs',
  'IDAT',
  'IEND',
]);

interface Chunk {
  type: string;
  /** Byte offsets of the whole chunk (length, type, data, CRC): [start, end). */
  start: number;
  end: number;
}

interface Walk {
  chunks: Chunk[];
  /** Where IEND ends, or null when there is none. */
  end: number | null;
  truncated: boolean;
}

/** A big-endian 32-bit number at this offset (PNG lengths and sizes); 0 past the end. */
function uint32(bytes: Uint8Array, at: number): number {
  if (at + 4 > bytes.length) return 0;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at);
}

function isPng(bytes: Uint8Array): boolean {
  return SIGNATURE.every((b, i) => bytes[i] === b);
}

/** The chunks up to and including IEND. */
function walk(bytes: Uint8Array): Walk {
  const chunks: Chunk[] = [];
  let at = SIGNATURE.length;
  while (at < bytes.length) {
    if (at + 8 > bytes.length) return { chunks, end: null, truncated: true };
    const end = at + 12 + uint32(bytes, at);
    if (end > bytes.length) return { chunks, end: null, truncated: true };
    const type = String.fromCodePoint(...bytes.slice(at + 4, at + 8));
    chunks.push({ type, start: at, end });
    if (type === 'IEND') return { chunks, end, truncated: false };
    at = end;
  }
  return { chunks, end: null, truncated: false };
}

/** Why a picture of this shape cannot be a mark, whatever its size: not square, or not sharp. */
function shapeProblem(width: number, height: number): string | null {
  const size = `${width}x${height} px`;
  if (width !== height) return `${size}: not square`;
  if (width < MIN_PNG_PX) return `${size}: under the ${MIN_PNG_PX} px a sharp mark needs`;
  return null;
}

/**
 * The side a downloaded raster is stored at (scripts/logos/import.ts): its own, capped at
 * MAX_PNG_PX. Never cropped or padded: a source that is not square or too small is refused.
 */
export function logoRasterSide(width: number, height: number): { side: number } | { problem: string } {
  const problem = shapeProblem(width, height);
  return problem === null ? { side: Math.min(width, MAX_PNG_PX) } : { problem };
}

/** A PNG's width and height from its header, or null when it has none. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isPng(bytes)) return null;
  const [header] = walk(bytes).chunks;
  if (header?.type !== 'IHDR') return null;
  return { width: uint32(bytes, header.start + 8), height: uint32(bytes, header.start + 12) };
}

function sizeProblems(bytes: Uint8Array, chunks: readonly Chunk[]): string[] {
  const [header] = chunks;
  if (header?.type !== 'IHDR') return ['the picture does not start with its header (IHDR)'];
  const [width, height] = [uint32(bytes, header.start + 8), uint32(bytes, header.start + 12)];
  const problems: string[] = [];
  const shape = shapeProblem(width, height);
  if (shape !== null) {
    problems.push(shape);
  } else if (width > MAX_PNG_PX) {
    problems.push(`${width}x${height} px: over the ${MAX_PNG_PX} px a tile logo needs`);
  }
  if (bytes.length > MAX_PNG_BYTES) {
    problems.push(
      `${Math.ceil(bytes.length / 1024)} KB: over the ${MAX_PNG_BYTES / 1024} KB a tile logo needs`,
    );
  }
  return problems;
}

export function pngProblems(bytes: Uint8Array): string[] {
  if (!isPng(bytes)) return ['not a PNG file'];
  const { chunks, end, truncated } = walk(bytes);
  if (truncated) return ['a chunk runs past the end of the file'];
  const extra = [...new Set(chunks.map((c) => c.type).filter((t) => !PICTURE_CHUNKS.has(t)))];
  return [
    ...sizeProblems(bytes, chunks),
    ...extra.map((t) => `${t} chunk: metadata or a payload, not the picture`),
    ...(end === null ? ['no end of picture (IEND)'] : []),
    ...(end !== null && end < bytes.length
      ? [`${bytes.length - end} bytes after the end of the picture`]
      : []),
  ];
}

/** The same PNG with only its picture chunks, byte for byte, and nothing after IEND. */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (!isPng(bytes)) throw new Error('not a PNG file');
  const { chunks, truncated } = walk(bytes);
  if (truncated) throw new Error('a chunk runs past the end of the file');
  const kept = chunks.filter((c) => PICTURE_CHUNKS.has(c.type));
  const out = new Uint8Array(SIGNATURE.length + kept.reduce((n, c) => n + c.end - c.start, 0));
  out.set(SIGNATURE, 0);
  let at = SIGNATURE.length;
  for (const c of kept) {
    out.set(bytes.subarray(c.start, c.end), at);
    at += c.end - c.start;
  }
  return out;
}
