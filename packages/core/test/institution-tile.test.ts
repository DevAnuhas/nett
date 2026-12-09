import { describe, expect, it } from 'vitest';
import {
  INSTITUTION_TILE,
  MONOGRAM_MAX_LETTERS,
  monogram,
  monogramLetterSize,
  tileMark,
} from '../src/institution-tile.ts';

/** Letters as people see them. */
function letterCount(text: string): number {
  return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length;
}

describe('monogram', () => {
  it('is the short code when it has at most three letters', () => {
    expect(monogram('Bank of Ceylon', 'BOC')).toBe('BOC');
    expect(monogram('Indian Bank', 'IB')).toBe('IB');
    expect(monogram('Habib Bank', 'HBL')).toBe('HBL');
  });

  it("is the name's initials, at most three and minor words skipped, when the short code is longer", () => {
    expect(monogram('DFCC Bank', 'DFCC')).toBe('DB');
    expect(monogram('Amana Bank', 'AMANA')).toBe('AB');
    expect(monogram('Pan Asia Bank', 'PABC')).toBe('PAB');
    expect(monogram('State Mortgage & Investment Bank', 'SMIB')).toBe('SMI');
    expect(monogram('Bank of the People and Co', 'BPCX')).toBe('BPC');
  });

  it('never returns more than three letters, so a tile shows it on one line', () => {
    for (const [name, shortCode] of [
      ['DFCC Bank', 'DFCC'],
      ['One Two Three Four Five', 'OTTFF'],
      ['Commercial Bank of Ceylon', 'COMBANK'],
    ] as const) {
      expect(letterCount(monogram(name, shortCode))).toBeLessThanOrEqual(MONOGRAM_MAX_LETTERS);
    }
  });

  it("falls back to the short code's first two letters when the name has one word", () => {
    expect(monogram('FriMi', 'FRIMI')).toBe('FR');
    expect(monogram('Citibank', 'CITI')).toBe('CI');
  });

  it('uses the name alone for a place with no short code (cash, a person)', () => {
    expect(monogram('Cash', null)).toBe('C');
    expect(monogram('Ama Perera', null)).toBe('AP');
    expect(monogram('Sample Joint Savings Pot', '')).toBe('SJS');
    expect(monogram('   ', null)).toBe('?');
  });

  it('counts letters as people see them, not as UTF-16 units', () => {
    expect(monogram('Éclair Örn', null)).toBe('ÉÖ');
    expect(monogram('😀 Jar', null)).toBe('😀J');
  });
});

describe('the tile', () => {
  it('is one plate, ink and hairline for logos, monograms and glyphs, the same in light and dark', () => {
    expect(INSTITUTION_TILE.colors).toStrictEqual({ plate: '#FFFFFF', ink: '#0E1A14', hairline: '#D9E2DC' });
  });

  it('sizes every mark as a share of the tile, so the web and the iPhone draw it alike', () => {
    expect(INSTITUTION_TILE.size).toStrictEqual({ webPx: 40, iosPt: 32 });
    const { cornerRadius, logo, monogram: letters, glyph } = INSTITUTION_TILE;
    for (const share of [cornerRadius, logo.inset, letters.size, letters.inset, glyph.size]) {
      expect(share).toBeGreaterThan(0);
      expect(share).toBeLessThan(1);
    }
  });

  it('shrinks three letters so the widest still fit the tile on one line', () => {
    const { size, inset } = INSTITUTION_TILE.monogram;
    expect(monogramLetterSize('B')).toBe(size);
    expect(monogramLetterSize('AB')).toBe(size);
    expect(monogramLetterSize('PAB')).toBeLessThan(size);
    // The widest capitals run about 0.95 em: three of them must fit between the side margins.
    expect(3 * 0.95 * monogramLetterSize('WWM')).toBeLessThanOrEqual(1 - 2 * inset + 0.05);
  });
});

describe('tileMark', () => {
  it('is the logo file when there is one, else the monogram', () => {
    expect(tileMark({ name: 'Sample Bank', shortCode: 'SB', logo: 'sample.svg' })).toStrictEqual({
      kind: 'logo',
      file: 'sample.svg',
    });
    expect(tileMark({ name: 'DFCC Bank', shortCode: 'DFCC', logo: null })).toStrictEqual({
      kind: 'monogram',
      text: 'DB',
    });
  });
});
