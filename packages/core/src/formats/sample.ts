/**
 * The minimised example a statement layout is learned from (docs/learned-formats.md §2.1): the rows
 * above the table and its header row, then the first data rows, every number replaced by '#' and
 * every month or weekday name by '@' (maskValues). The
 * model learns which column is which from labels and shapes; no amount, balance, date, account
 * number or reference leaves Nett. The server removes the owner's name words before sending.
 * Pure, never throws.
 */
import { cellText } from '../parsers/shared/sheet.ts';
import type { Cell, StatementTable, TableContainer } from './table.ts';
import { isBlankRow } from './table.ts';

/** At most this many non-empty rows above the header go in the sample. */
export const SAMPLE_ROWS_ABOVE = 10;
/** And this many data rows after it. */
export const SAMPLE_DATA_ROWS = 8;
/** Without a recognisable header, this many non-empty rows from the top: never more than with one. */
export const SAMPLE_FALLBACK_ROWS = SAMPLE_ROWS_ABOVE + 1 + SAMPLE_DATA_ROWS;
export const SAMPLE_COLUMNS = 12;
export const SAMPLE_CELL_CHARS = 60;

/** Every number in every script: digits, superscripts, fractions, circled and Tamil numbers. */
const NUMBER = /\p{N}/gu;
const HAS_DIGIT = /\p{N}/u;
/**
 * Month and weekday names, whole words, any case: a date written with them would otherwise send
 * its month. Code infers the date format from the real file, so the model never needs them.
 */
const DATE_WORD =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/giu;
const HAS_LETTER = /\p{L}/u;
const MIN_HEADER_LABELS = 3;

/**
 * What a value looks like without its value, shape kept: every number character (any script)
 * becomes '#', every letter of a month or weekday name '@'. '03-Nov-2026' is '##-@@@-####'.
 */
export function maskValues(text: string): string {
  return text.replaceAll(NUMBER, '#').replaceAll(DATE_WORD, (word) => '@'.repeat(word.length));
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
}

function maskedCell(cell: Cell | undefined): string {
  return maskValues(cellText(cell)).slice(0, SAMPLE_CELL_CHARS);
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

/** The header-like row followed by the longest run of rows with digits (the transactions). */
function guessHeader(rows: readonly Cell[][], filled: readonly number[]): HeaderGuess | null {
  let best: HeaderGuess | null = null;
  for (const [k, at] of filled.entries()) {
    const row = rows[at];
    if (row === undefined || !looksLikeHeader(row)) continue;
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

function sampleOf(table: StatementTable, sheet: number, indexes: readonly number[]): StatementSample {
  const rows = table.sheets[sheet] ?? [];
  const width = Math.min(SAMPLE_COLUMNS, Math.max(0, ...indexes.map((i) => rows[i]?.length ?? 0)));
  return {
    container: table.container,
    sheet,
    rowIndex: [...indexes],
    rows: indexes.map((i) => Array.from({ length: width }, (_, c) => maskedCell(rows[i]?.[c]))),
  };
}

/**
 * The sample for a table: on the sheet whose header guess has the longest run of data rows, up to
 * SAMPLE_ROWS_ABOVE non-empty rows above the header, the header, and SAMPLE_DATA_ROWS rows after
 * it. Without a header guess, the first SAMPLE_FALLBACK_ROWS non-empty rows of the first sheet that
 * has any. Null for a table with nothing in it.
 */
export function statementSample(table: StatementTable): StatementSample | null {
  let chosen: { sheet: number; guess: HeaderGuess; filled: number[] } | null = null;
  for (const [sheet, rows] of table.sheets.entries()) {
    const filled = filledRows(rows);
    const guess = guessHeader(rows, filled);
    if (guess !== null && (chosen === null || guess.run > chosen.guess.run)) {
      chosen = { sheet, guess, filled };
    }
  }
  if (chosen !== null) {
    const { sheet, guess, filled } = chosen;
    const k = filled.indexOf(guess.at);
    const indexes = filled.slice(Math.max(0, k - SAMPLE_ROWS_ABOVE), k + 1 + SAMPLE_DATA_ROWS);
    return sampleOf(table, sheet, indexes);
  }
  for (const [sheet, rows] of table.sheets.entries()) {
    const filled = filledRows(rows);
    if (filled.length > 0) return sampleOf(table, sheet, filled.slice(0, SAMPLE_FALLBACK_ROWS));
  }
  return null;
}
