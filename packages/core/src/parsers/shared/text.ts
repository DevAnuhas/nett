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

/** A letter and its marks (a Sinhala or Tamil vowel sign): one unit of a letter-spaced word. */
const LETTER_UNIT = String.raw`\p{L}\p{M}*`;
const LETTER_RUN = new RegExp(
  String.raw`(?<![\p{L}\p{M}])${LETTER_UNIT}(?: ${LETTER_UNIT}){2,}(?![\p{L}\p{M}])`,
  'gu',
);

export interface LetterRun {
  /** The letters joined. */
  letters: string;
  /** Each letter (with its marks), and where it starts in the text. */
  units: string[];
  positions: number[];
}

/**
 * Runs of three or more single letters each separated by one space ("P E R E R A"): how a PDF
 * prints a letter-spaced heading or name. The name scrub and the month mask match inside them.
 */
export function letterSpacedRuns(text: string): { letters: string; positions: number[] }[] {
  return letterRuns(text).map(({ letters, positions }) => ({ letters, positions }));
}

/** The runs with each letter unit, for replacing letters one by one. */
export function letterRuns(text: string): LetterRun[] {
  const runs: LetterRun[] = [];
  for (const match of text.matchAll(LETTER_RUN)) {
    const units = match[0].split(' ');
    const positions: number[] = [];
    let at = match.index;
    for (const unit of units) {
      positions.push(at);
      at += unit.length + 1;
    }
    runs.push({ letters: units.join(''), units, positions });
  }
  return runs;
}

/** The letters of a run inside some stretch `matches` accepts, by where each starts. */
function matchedUnits(run: LetterRun, matches: (letters: string) => boolean): [number, string][] {
  const found: [number, string][] = [];
  for (let i = 0; i < run.units.length; i += 1) {
    for (let j = i + 1; j <= run.units.length; j += 1) {
      if (matches(run.units.slice(i, j).join(''))) {
        for (let k = i; k < j; k += 1) found.push([run.positions[k] ?? 0, run.units[k] ?? '']);
      }
    }
  }
  return found;
}

/**
 * The text with every letter of a letter-spaced run replaced by `replace(unit)` where `matches`
 * holds for some stretch of the run's letters (at any offset), its spaces kept.
 */
export function replaceInLetterRuns(
  text: string,
  matches: (letters: string) => boolean,
  replace: (unit: string) => string,
): string {
  const chosen = new Map<number, string>();
  for (const run of letterRuns(text)) {
    for (const [at, unit] of matchedUnits(run, matches)) chosen.set(at, unit);
  }
  if (chosen.size === 0) return text;
  let out = '';
  let i = 0;
  for (const at of [...chosen.keys()].toSorted((a, b) => a - b)) {
    const unit = chosen.get(at) ?? '';
    out += text.slice(i, at) + replace(unit);
    i = at + unit.length;
  }
  return out + text.slice(i);
}
