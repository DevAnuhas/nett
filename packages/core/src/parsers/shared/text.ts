/** Text helpers shared by every bank plug-in. Pure, runtime-agnostic, never throw. */

/**
 * Zero-width characters (U+200B-U+200D, U+2060, U+FEFF) and the soft hyphen (U+00AD), as a
 * pattern source the phone's Replace Text runs too (parsers/shortcut.ts).
 */
export const INVISIBLE_SOURCE = String.raw`[\u200B-\u200D\u2060\uFEFF\u00AD]`;
const ZERO_WIDTH = new RegExp(INVISIBLE_SOURCE, 'gu');
const WHITESPACE_RUN = /\s+/gu;

/** Trims and collapses every whitespace run (spaces, tabs, line breaks, NBSP) to one space. */
export function collapseSpaces(text: string): string {
  return text.replaceAll(WHITESPACE_RUN, ' ').trim();
}

/**
 * Compatibility-normalises (NFKC: full-width letters, ligatures) and removes zero-width and soft
 * hyphen characters, then collapses whitespace. Used before pattern matching on free text.
 */
export function cleanText(text: string): string {
  return collapseSpaces(text.normalize('NFKC').replaceAll(ZERO_WIDTH, ''));
}

// Byte-order marks, in decimal (the formatter and the linter disagree on hex digit case).
const BOM_FF = 255;
const BOM_FE = 254;

/** Decodes file bytes as text: UTF-8 by default, UTF-16 when a byte-order mark says so. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === BOM_FF && bytes[1] === BOM_FE) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === BOM_FE && bytes[1] === BOM_FF) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  // TextDecoder('utf-8') strips a leading BOM by default and replaces invalid sequences.
  return new TextDecoder('utf-8').decode(bytes);
}
