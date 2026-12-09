/**
 * The minimised example a statement layout is learned from (docs/learned-formats.md §2.1): on one
 * sheet, the rows above the table, its header row and the rows after it, each cell masked by
 * maskValues: email addresses, every word with a number in it, and month and weekday names in
 * English, Sinhala and Tamil. The model learns which column is which from labels and shapes; no
 * amount, balance, date, account number or reference written in figures leaves Nett. The server
 * removes the owner's name words before sending. Pure, never throws.
 */
import { cellText } from '../parsers/shared/sheet.ts';
import { replaceInLetterRuns } from '../parsers/shared/text.ts';
import type { Cell, StatementTable, TableContainer } from './table.ts';
import { inHeaderWindow, isBlankRow, locateHeader, rowLabels } from './table.ts';

/** At most this many non-empty rows above the header go in the sample. */
export const SAMPLE_ROWS_ABOVE = 10;
/** And this many data rows after it. */
export const SAMPLE_DATA_ROWS = 8;
/** Without a recognisable header, this many non-empty rows from the top: never more than with one. */
export const SAMPLE_FALLBACK_ROWS = SAMPLE_ROWS_ABOVE + 1 + SAMPLE_DATA_ROWS;
export const SAMPLE_COLUMNS = 12;
export const SAMPLE_CELL_CHARS = 60;

/** Every number in every script: digits, superscripts, fractions, circled and Tamil numbers. */
const HAS_DIGIT = /\p{N}/u;
const HAS_LETTER = /\p{L}/u;
const MIN_HEADER_LABELS = 3;

/** A character an email address's local part may hold (RFC 5322 atext and dots, any script). */
const EMAIL_LOCAL_CHAR = String.raw`[\p{L}\p{M}\p{N}!#$%&'*+/=?^_\x60{|}~.\-]`;
const EMAIL_DOMAIN_LABEL = String.raw`[\p{L}\p{M}\p{N}\-]+`;
/**
 * An email address. It starts only where a local part can start (the lookbehind), so a long run
 * of local-part characters with no '@' costs one pass, not one per character.
 */
const EMAIL = new RegExp(
  `(?<!${EMAIL_LOCAL_CHAR})${EMAIL_LOCAL_CHAR}+@${EMAIL_DOMAIN_LABEL}(?:\\.${EMAIL_DOMAIN_LABEL})*`,
  'gu',
);
/**
 * A word, for numbers: a run of anything but white space, punctuation and symbols. Letters, marks
 * and numbers, and the invisible characters that sit inside a word (a zero-width joiner in
 * Sinhala, a zero-width space), so 'FT1234ABCD' is one word and '1,250.00' is three.
 */
const WORD = /[^\p{White_Space}\p{P}\p{S}]+/gu;
/**
 * A word, for names: letters and marks (Sinhala and Tamil vowel signs are marks), joined only by
 * invisible format characters. Its edges are any other character, '_' and '.' included, so
 * '03_Nov_2026' has the word 'Nov' where \b found none.
 */
const LETTER_WORD = /[\p{L}\p{M}]+(?:\p{Cf}+[\p{L}\p{M}]+)*/gu;
const FORMAT_CHAR = /\p{Cf}/gu;

/** Each month and weekday with its common short forms. */
const ENGLISH_MONTHS = [
  ['January', 'Jan'],
  ['February', 'Feb'],
  ['March', 'Mar'],
  ['April', 'Apr'],
  ['May'],
  ['June', 'Jun'],
  ['July', 'Jul'],
  ['August', 'Aug'],
  ['September', 'Sep', 'Sept'],
  ['October', 'Oct'],
  ['November', 'Nov'],
  ['December', 'Dec'],
].flat();
const ENGLISH_DAYS = [
  ['Monday', 'Mon'],
  ['Tuesday', 'Tue', 'Tues'],
  ['Wednesday', 'Wed', 'Weds'],
  ['Thursday', 'Thu', 'Thur', 'Thurs'],
  ['Friday', 'Fri'],
  ['Saturday', 'Sat'],
  ['Sunday', 'Sun'],
].flat();
/**
 * Gregorian months as written in Sri Lanka. April is usually written with a zero-width joiner
 * (U+200D) after the al-lakuna of ප්; here without one, since a word matches with or without it.
 */
const SINHALA_MONTHS = [
  'ජනවාරි', // January
  'පෙබරවාරි', // February
  'මාර්තු', // March
  'අප්රේල්', // April
  'මැයි', // May
  'ජූනි', // June
  'ජුනි', // June, short u
  'ජූලි', // July
  'ජුලි', // July, short u
  'අගෝස්තු', // August
  'සැප්තැම්බර්', // September
  'ඔක්තෝබර්', // October
  'නොවැම්බර්', // November
  'දෙසැම්බර්', // December
];
/** Thursday, like April, is usually written with a zero-width joiner (U+200D) after බ්. */
const SINHALA_DAYS = [
  'ඉරිදා', // Sunday
  'සඳුදා', // Monday
  'අඟහරුවාදා', // Tuesday
  'බදාදා', // Wednesday
  'බ්රහස්පතින්දා', // Thursday
  'සිකුරාදා', // Friday
  'සෙනසුරාදා', // Saturday
];
/** Gregorian months, with the spellings Sri Lanka uses for February, August and October too. */
const TAMIL_MONTHS = [
  'ஜனவரி', // January
  'பிப்ரவரி', // February
  'பெப்ரவரி', // February, Sri Lanka
  'மார்ச்', // March
  'ஏப்ரல்', // April
  'மே', // May
  'ஜூன்', // June
  'ஜூலை', // July
  'ஆகஸ்ட்', // August
  'ஓகஸ்ட்', // August, Sri Lanka
  'செப்டம்பர்', // September
  'அக்டோபர்', // October
  'ஒக்டோபர்', // October, Sri Lanka
  'நவம்பர்', // November
  'டிசம்பர்', // December
];
/** Each weekday short and in full, with கிழமை (day) joined on as dates print it. */
const TAMIL_DAYS = [
  'ஞாயிறு', // Sunday
  'ஞாயிற்றுக்கிழமை',
  'திங்கள்', // Monday
  'திங்கட்கிழமை',
  'செவ்வாய்', // Tuesday
  'செவ்வாய்க்கிழமை',
  'புதன்', // Wednesday
  'புதன்கிழமை',
  'வியாழன்', // Thursday
  'வியாழக்கிழமை',
  'வெள்ளி', // Friday
  'வெள்ளிக்கிழமை',
  'சனி', // Saturday
  'சனிக்கிழமை',
];

/**
 * How a word is looked up: without invisible format characters (a zero-width joiner or not), in
 * NFKC (a composed or decomposed vowel sign, full-width letters) and lower case.
 */
function nameKey(word: string): string {
  return word.replaceAll(FORMAT_CHAR, '').normalize('NFKC').toLowerCase();
}

const DATE_NAMES: ReadonlySet<string> = new Set(
  [ENGLISH_MONTHS, ENGLISH_DAYS, SINHALA_MONTHS, SINHALA_DAYS, TAMIL_MONTHS, TAMIL_DAYS]
    .flat()
    .map((name) => nameKey(name)),
);

/** A month or weekday name or short form, in English, Sinhala or Tamil ('Nov', 'Saturday'). */
export function isDateName(word: string): boolean {
  return DATE_NAMES.has(nameKey(word));
}

/** Any one character (code point), line breaks included. */
const CODE_POINT = /./gsu;

/** `mask` for every character (code point) of `text`, so the shape stays. */
function maskEvery(text: string, mask: '#' | '@'): string {
  return text.replaceAll(CODE_POINT, mask);
}

/**
 * What a value looks like without its value, in this order:
 * 1. every email address becomes one '#', so no part of it goes (its length and shape tell a
 *    layout nothing; never '@', which stands for a month or weekday letter);
 * 2. every word with a number in it (any script) becomes '#' throughout, keeping the punctuation
 *    between words: 'FT1234ABCD' is '##########', '1,250.00' is '#,###.##';
 * 3. every word that is a month or weekday name or short form, in English, Sinhala or Tamil,
 *    becomes '@' throughout: '03-Nov-2026' is '##-@@@-####'.
 * One mask character per code point (for these scripts, one per UTF-16 code unit), a joiner
 * inside a word included.
 */
export function maskValues(text: string): string {
  const masked = text
    .replaceAll(EMAIL, '#')
    .replaceAll(WORD, (word) => (HAS_DIGIT.test(word) ? maskEvery(word, '#') : word))
    .replaceAll(LETTER_WORD, (word) => (isDateName(word) ? maskEvery(word, '@') : word));
  // A month or day name printed one letter at a time ("N O V"), found anywhere inside the run.
  return replaceInLetterRuns(
    masked,
    (letters) => isDateName(letters),
    (unit) => maskEvery(unit, '@'),
  );
}

/** What the model sees, and where each of its rows came from. */
export interface StatementSample {
  container: TableContainer;
  /** Masked cells, at most SAMPLE_COLUMNS per row, each at most SAMPLE_CELL_CHARS. */
  rows: string[][];
  /** The sheet the rows come from. */
  sheet: number;
  /** For each sample row, its row index in that sheet. */
  rowIndex: number[];
  /**
   * The row of the sheet the sample is anchored on: the heading apply will find again (§3.2), or
   * null when no heading was found. Never sent.
   */
  headingRow: number | null;
}

/**
 * Masked, then cut: cut first, a cell could end in half an email address, or in the letters of a
 * word whose number fell past the cut.
 */
function maskedCell(cell: Cell | undefined): string {
  return cutAtWord(maskValues(cellText(cell)), SAMPLE_CELL_CHARS);
}

/** A character of a word, masked or not: letters, marks, numbers, joiners and the masks. */
const WORD_CHAR = /[\p{L}\p{M}\p{N}\p{Cf}#@]/u;

/**
 * At most `max` characters, never ending in part of a word: a word crossing the cut is left out
 * whole, so a profile-name word there is not sent as its first letters (which name removal would
 * not recognise). Only a single word longer than the cell is cut inside itself.
 */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  if (!WORD_CHAR.test(text.charAt(max))) return text.slice(0, max);
  let end = max;
  while (end > 0 && WORD_CHAR.test(text.charAt(end - 1))) end -= 1;
  // One word longer than the whole cell has no edge to cut back to: it is cut where it is.
  return text.slice(0, end === 0 ? max : end);
}

/** A row that reads like column labels: three or more cells with letters, none with a digit. */
function looksLikeHeader(row: readonly Cell[]): boolean {
  const cells = row.map((c) => cellText(c)).filter((t) => t !== '');
  return (
    cells.length >= MIN_HEADER_LABELS &&
    cells.every((t) => !HAS_DIGIT.test(t)) &&
    cells.filter((t) => HAS_LETTER.test(t)).length >= MIN_HEADER_LABELS
  );
}

function hasDigits(row: readonly Cell[]): boolean {
  return row.some((c) => typeof c === 'number' || HAS_DIGIT.test(cellText(c)));
}

/** Non-empty row indexes of a sheet. */
function filledRows(rows: readonly Cell[][]): number[] {
  return rows.flatMap((row, i) => (isBlankRow(row) ? [] : [i]));
}

interface HeaderGuess {
  at: number;
  /** Non-empty rows with digits right after it: a table header is followed by many. */
  run: number;
}

/**
 * The header-like row followed by the longest run of rows with digits (the transactions); only a
 * row `canHead` allows (inside the heading window) may be the header, its run may go past it.
 */
function guessHeader(
  rows: readonly Cell[][],
  filled: readonly number[],
  canHead: (row: number) => boolean,
): HeaderGuess | null {
  let best: HeaderGuess | null = null;
  for (const [k, at] of filled.entries()) {
    const row = rows[at];
    if (row === undefined || !canHead(at) || !looksLikeHeader(row)) continue;
    let run = 0;
    for (const next of filled.slice(k + 1)) {
      const r = rows[next];
      if (r === undefined || !hasDigits(r)) break;
      run += 1;
    }
    if (run > 0 && (best === null || run > best.run)) best = { at, run };
  }
  return best;
}

function sampleOf(
  table: StatementTable,
  at: { sheet: number; headingRow: number | null },
  indexes: readonly number[],
): StatementSample {
  const { sheet, headingRow } = at;
  const rows = table.sheets[sheet] ?? [];
  const width = Math.min(SAMPLE_COLUMNS, Math.max(0, ...indexes.map((i) => rows[i]?.length ?? 0)));
  return {
    container: table.container,
    sheet,
    headingRow,
    rowIndex: [...indexes],
    rows: indexes.map((i) => Array.from({ length: width }, (_, c) => maskedCell(rows[i]?.[c]))),
  };
}

/**
 * The sample for a table: on the sheet whose header guess has the longest run of data rows, up to
 * SAMPLE_ROWS_ABOVE non-empty rows just above the header, the header, and up to SAMPLE_DATA_ROWS
 * non-empty rows after it, however deep in the sheet the header is. Without a header guess, the
 * first SAMPLE_FALLBACK_ROWS non-empty rows of the first sheet that has any. At most SAMPLE_COLUMNS
 * columns, each cell masked and cut to SAMPLE_CELL_CHARS. Null for a table with nothing in it.
 * The disclosure says all of this in words (ai-disclosure.ts `LEARNING_SENT.statements`, whose
 * test reads these constants): change the two together.
 */
export function statementSample(table: StatementTable): StatementSample | null {
  const anchor = anchorOf(table);
  if (anchor !== null) {
    const filled = filledRows(table.sheets[anchor.sheet] ?? []);
    const k = filled.indexOf(anchor.row);
    const indexes = filled.slice(Math.max(0, k - SAMPLE_ROWS_ABOVE), k + 1 + SAMPLE_DATA_ROWS);
    return sampleOf(table, { sheet: anchor.sheet, headingRow: anchor.row }, indexes);
  }
  for (const [sheet, rows] of table.sheets.entries()) {
    const filled = filledRows(rows);
    if (filled.length > 0) {
      return sampleOf(table, { sheet, headingRow: null }, filled.slice(0, SAMPLE_FALLBACK_ROWS));
    }
  }
  return null;
}

/**
 * Where the sample is anchored (§3.2): a PDF's table heading as its reader chose it; otherwise the
 * heading guess with the longest run of data rows, found only inside the heading window and moved
 * to the first row with the same labels, which is where apply finds it again (`locateHeader`).
 */
function anchorOf(table: StatementTable): { sheet: number; row: number } | null {
  if (table.pdf !== null) {
    return table.pdf.headingRow === null ? null : { sheet: 0, row: table.pdf.headingRow };
  }
  let chosen: { sheet: number; guess: HeaderGuess } | null = null;
  for (const [sheet, rows] of table.sheets.entries()) {
    const guess = guessHeader(rows, filledRows(rows), (row) => inHeaderWindow(table, row));
    if (guess !== null && (chosen === null || guess.run > chosen.guess.run)) chosen = { sheet, guess };
  }
  if (chosen === null) return null;
  const heading = table.sheets[chosen.sheet]?.[chosen.guess.at] ?? [];
  return locateHeader(rowLabels(heading), table) ?? { sheet: chosen.sheet, row: chosen.guess.at };
}
