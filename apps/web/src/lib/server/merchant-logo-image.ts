import 'server-only';
import sharp from 'sharp';
import type { LogoImage } from '@nett/server/merchant-logos/resolve.ts';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_PIXELS = 1024 * 1024;

function hasPrefix(bytes: Uint8Array, signature: Uint8Array): boolean {
  return signature.every((byte, i) => bytes[i] === byte);
}

function raster(bytes: Uint8Array): boolean {
  return (
    hasPrefix(bytes, PNG) ||
    (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    (Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' &&
      Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP')
  );
}

function icoFrames(bytes: Uint8Array): Uint8Array[] {
  if (bytes.byteLength < 22) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) return [];
  const count = view.getUint16(4, true);
  if (count > 32 || 6 + count * 16 > bytes.byteLength) return [];
  const selected: { image: Uint8Array; width: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = 6 + i * 16;
    const length = view.getUint32(entry + 8, true);
    const offset = view.getUint32(entry + 12, true);
    if (offset < 6 + count * 16 || offset + length > bytes.byteLength) continue;
    selected.push({ image: bytes.subarray(offset, offset + length), width: view.getUint8(entry) || 256 });
  }
  return selected
    .toSorted((a, b) => b.width - a.width)
    .slice(0, 4)
    .map(({ image }) => image);
}

interface Bitmap {
  width: number;
  height: number;
  rgba: Uint8Array;
}

interface IconLayout {
  header: number;
  width: number;
  height: number;
  pixelBytes: number;
}

function iconLayout(source: Uint8Array): IconLayout | null {
  if (source.byteLength < 40) return null;
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const header = view.getUint32(0, true);
  const width = view.getInt32(4, true);
  const tall = view.getInt32(8, true);
  const bits = view.getUint16(14, true);
  if (
    header < 40 ||
    width < 16 ||
    width > 256 ||
    tall < 32 ||
    tall > 512 ||
    tall % 2 !== 0 ||
    (bits !== 24 && bits !== 32) ||
    view.getUint16(12, true) !== 1 ||
    view.getUint32(16, true) !== 0
  ) {
    return null;
  }
  return { header, width, height: tall / 2, pixelBytes: bits === 32 ? 4 : 3 };
}

/** Uncompressed 24/32-bit ICO frames store bottom-up BGR plus a one-bit transparency mask. */
function iconBitmap(source: Uint8Array): Bitmap | null {
  const layout = iconLayout(source);
  if (layout === null) return null;
  const { header, width, height, pixelBytes } = layout;
  const stride = Math.ceil((width * pixelBytes) / 4) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const masks = header + stride * height;
  if (masks + maskStride * height > source.byteLength) return null;
  const abgr = source.subarray(header, masks);
  const useAlpha = pixelBytes === 4 && abgr.some((value, i) => i % 4 === 3 && value !== 0);
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = height - 1 - y;
    for (let x = 0; x < width; x += 1) {
      const input = row * stride + x * pixelBytes;
      const output = (y * width + x) * 4;
      const mask = source[masks + row * maskStride + Math.floor(x / 8)] ?? 0;
      const transparent = Math.floor(mask / 2 ** (7 - (x % 8))) % 2 === 1;
      rgba[output] = abgr[input + 2] ?? 0;
      rgba[output + 1] = abgr[input + 1] ?? 0;
      rgba[output + 2] = abgr[input] ?? 0;
      const alpha = useAlpha ? (abgr[input + 3] ?? 0) : 255;
      rgba[output + 3] = transparent ? 0 : alpha;
    }
  }
  return { width, height, rgba };
}

async function cleanRaster(pixels: Uint8Array): Promise<LogoImage | null> {
  try {
    const encoded = raster(pixels);
    const bitmap = encoded ? null : iconBitmap(pixels);
    if (!encoded && bitmap === null) return null;
    const image =
      bitmap === null
        ? sharp(pixels, { failOn: 'warning', limitInputPixels: MAX_PIXELS })
        : sharp(bitmap.rgba, { raw: { width: bitmap.width, height: bitmap.height, channels: 4 } });
    const metadata = await image.metadata();
    if (metadata.width < 16 || metadata.height < 16 || (metadata.pages ?? 1) !== 1) return null;
    const { data, info } = await image
      .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .png()
      .toBuffer({ resolveWithObject: true });
    return { png: new Uint8Array(data), width: info.width, height: info.height };
  } catch {
    return null;
  }
}

/** Decode bounded raster input and emit PNG without EXIF, XMP, comments or other metadata. */
export async function sanitizeMerchantLogo(bytes: Uint8Array): Promise<LogoImage | null> {
  if (raster(bytes)) return cleanRaster(bytes);
  for (const frame of icoFrames(bytes)) {
    // oxlint-disable-next-line no-await-in-loop -- stop when the largest supported frame decodes
    const image = await cleanRaster(frame);
    if (image !== null) return image;
  }
  return null;
}
