import { describe, expect, it } from 'vitest';
import { MAX_PNG_BYTES, pngProblems, stripPngMetadata } from './png-safety';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** A number as 4 big-endian bytes. */
function be32(value: number): number[] {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return [...out];
}

/** One chunk: length, type, data and a CRC (unchecked here: only the structure matters). */
function chunk(type: string, data: readonly number[] = []): number[] {
  return [...be32(data.length), ...new TextEncoder().encode(type), ...data, 0, 0, 0, 0];
}

/** IHDR data for a width x height RGBA picture. */
function ihdr(width: number, height: number): number[] {
  return [...be32(width), ...be32(height), 8, 6, 0, 0, 0];
}

function png(...parts: readonly number[][]): Uint8Array {
  return Uint8Array.from([...SIGNATURE, ...parts.flat()]);
}

const HEADER = chunk('IHDR', ihdr(80, 40));
const COLOURS = chunk('sRGB', [0]);
const PIXELS = chunk('IDAT', [1, 2, 3]);
const END = chunk('IEND');

describe('pngProblems', () => {
  it('passes a picture with only its pixels and how to show its colours', () => {
    expect(pngProblems(png(HEADER, COLOURS, PIXELS, END))).toStrictEqual([]);
  });

  it.each([
    ['EXIF metadata', 'eXIf'],
    ['XMP or text', 'iTXt'],
    ['plain text', 'tEXt'],
    ['compressed text', 'zTXt'],
    ['an unknown chunk', 'zzZZ'],
  ])('flags %s', (_name, type) => {
    expect(pngProblems(png(HEADER, chunk(type, [65, 66]), COLOURS, PIXELS, END))).toStrictEqual([
      `${type} chunk: metadata or a payload, not the picture`,
    ]);
  });

  it('flags bytes after the picture ends (a file that is two things at once)', () => {
    expect(pngProblems(png(HEADER, PIXELS, END, [60, 104, 116, 109, 108, 62]))).toStrictEqual([
      '6 bytes after the end of the picture',
    ]);
  });

  it('flags a picture larger than the tile needs', () => {
    expect(pngProblems(png(chunk('IHDR', ihdr(81, 40)), PIXELS, END))).toStrictEqual([
      '81x40 px: over the 80 px a tile logo needs',
    ]);
  });

  it('flags what is not a whole PNG', () => {
    expect([
      pngProblems(Uint8Array.from([60, 115, 118, 103, 62])),
      pngProblems(png(HEADER, PIXELS)),
      pngProblems(png(HEADER).slice(0, 20)),
      pngProblems(png(PIXELS, END)),
    ]).toStrictEqual([
      ['not a PNG file'],
      ['no end of picture (IEND)'],
      ['a chunk runs past the end of the file'],
      ['the picture does not start with its header (IHDR)'],
    ]);
  });

  it('flags a heavy file', () => {
    const heavy = png(
      HEADER,
      chunk(
        'IDAT',
        Array.from({ length: MAX_PNG_BYTES }, () => 0),
      ),
      END,
    );
    expect(pngProblems(heavy)).toStrictEqual(['33 KB: over the 32 KB a tile logo needs']);
  });
});

describe('stripPngMetadata', () => {
  it('keeps the picture chunks byte for byte and drops metadata and anything after the end', () => {
    const dirty = png(HEADER, chunk('eXIf', [1, 2]), COLOURS, chunk('iTXt', [3]), PIXELS, END, [9, 9]);
    const clean = stripPngMetadata(dirty);
    expect([pngProblems(clean), [...clean]]).toStrictEqual([[], [...png(HEADER, COLOURS, PIXELS, END)]]);
  });

  it('refuses what is not a PNG', () => {
    expect(() => stripPngMetadata(Uint8Array.from([1, 2, 3]))).toThrow('not a PNG file');
  });
});
