/**
 * Synthetic PNG bytes for tests (png-safety.test.ts, logo-raster.test.ts): the chunk structure
 * only, with unchecked CRCs and no real pixels. Never shipped: only tests import it.
 */
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** A number as 4 big-endian bytes. */
function be32(value: number): number[] {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return [...out];
}

/** One chunk: length, type, data and a CRC (unchecked here: only the structure matters). */
export function chunk(type: string, data: readonly number[] = []): number[] {
  return [...be32(data.length), ...new TextEncoder().encode(type), ...data, 0, 0, 0, 0];
}

/** IHDR data for a width x height RGBA picture. */
export function ihdr(width: number, height: number): number[] {
  return [...be32(width), ...be32(height), 8, 6, 0, 0, 0];
}

export function png(...parts: readonly number[][]): Uint8Array {
  return Uint8Array.from([...SIGNATURE, ...parts.flat()]);
}

/** A whole picture of this size: header, pixels, end. */
export function pngOfSize(width: number, height: number): Uint8Array {
  return png(chunk('IHDR', ihdr(width, height)), chunk('IDAT', [1, 2, 3]), chunk('IEND'));
}
