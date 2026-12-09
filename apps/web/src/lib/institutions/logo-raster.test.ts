import { describe, expect, it, vi } from 'vitest';
import { rasterLogo } from '../../../../../scripts/logos/raster.ts';
import type { RasterConverter } from '../../../../../scripts/logos/raster.ts';
import { pngSize } from './png-safety';
import { pngOfSize } from './test-png';

/**
 * A stand-in for sips: the source is already the PNG it would make, and scaling makes a clean
 * square of the asked side. Records what it was asked, so a refusal can be shown to stop the import
 * before anything is scaled.
 */
function converter(): RasterConverter & { scaled: number[] } {
  const scaled: number[] = [];
  return {
    scaled,
    toPng: vi.fn<RasterConverter['toPng']>(async (source) => source),
    scale: vi.fn<RasterConverter['scale']>(async (_png, side) => {
      scaled.push(side);
      return pngOfSize(side, side);
    }),
  };
}

describe('rasterLogo (scripts/logos/import.ts, D-130)', () => {
  it('stores a big square mark at the 256 px cap', async () => {
    const convert = converter();
    const stored = await rasterLogo(pngOfSize(1024, 1024), convert);
    expect(pngSize(stored)).toStrictEqual({ width: 256, height: 256 });
    expect(convert.scaled).toStrictEqual([256]);
  });

  it('stores a small square mark at its own side', async () => {
    const convert = converter();
    const stored = await rasterLogo(pngOfSize(180, 180), convert);
    expect(pngSize(stored)).toStrictEqual({ width: 180, height: 180 });
  });

  it('refuses a mark that is not square, before scaling anything', async () => {
    const convert = converter();
    await expect(rasterLogo(pngOfSize(512, 500), convert)).rejects.toThrow('512x500 px: not square');
    expect(convert.scaled).toStrictEqual([]);
  });

  it('refuses a mark under 180 px, before scaling anything', async () => {
    const convert = converter();
    await expect(rasterLogo(pngOfSize(120, 120), convert)).rejects.toThrow(
      '120x120 px: under the 180 px a sharp mark needs',
    );
    expect(convert.scaled).toStrictEqual([]);
  });

  it('refuses what is not a PNG, JPEG or WebP before converting it', async () => {
    const convert = converter();
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    await expect(rasterLogo(svg, convert)).rejects.toThrow('not a PNG, JPEG or WebP file');
    expect(convert.toPng).not.toHaveBeenCalled();
  });
});
