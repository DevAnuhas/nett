/**
 * A PDF's text layer as one sheet of rows and cells (docs/learned-formats.md §7.1, D-135), from
 * text items already placed on their pages (pdf.ts places them). Columns come from the table's own
 * heading, page furniture is dropped by identity across pages, and a line the columns can't cut
 * cleanly is marked unclear, never guessed. A judgement about layout only: every value is still
 * read and checked by apply and validate. Pure, deterministic, never throws.
 */
import { collapseSpaces } from '../parsers/shared/text.ts';
import { isDateName, LETTER_WORD } from './date-names.ts';

/** The version of what makes a PDF's cells; saved with every PDF layout, bumped by any change that moves a cell. */
export const PDF_READER = 'pdf-1';

/** A text item in display space: x to the right and y down, in points, after the page's /Rotate. */
export interface PlacedText {
  text: string;
  /** Left edge. */
  x: number;
  /** Baseline, from the top of the page. */
  y: number;
  width: number;
  fontSize: number;
  /** Not horizontal on the page (a diagonal watermark): left out. */
  rotated: boolean;
}

export interface PlacedPage {
  width: number;
  height: number;
  items: readonly PlacedText[];
}

export interface PdfSheet {
  rows: string[][];
  /** Where each page's rows start in `rows`. */
  pageStarts: number[];
  /** The table heading's first appearance, as a row of `rows`; null when the file has none. */
  headingRow: number | null;
  /** Rows with an item across a column's edge: apply holds them inside the table. */
  unclearRows: number[];
  /** Rows printed at the bottom of two or more pages with amounts and no date (§4's page totals). */
  pageTotalRows: number[];
  /**
   * Furniture and page numbers left out, each with the row it followed (-1: none yet), and whether
   * it held a number other than a page number (so could have been a payment).
   */
  dropped: { page: number; afterRow: number; couldHidePayment: boolean }[];
}

const MIN_FONT_SIZE = 2;
/** The same text this close again is fake bold: one item. */
const FAKE_BOLD_POINTS = 0.5;
/** Baselines within this share of the page's typical font size are one line. */
const SAME_LINE = 0.5;
/** Gaps under this share of an em join without a space, under CELL_GAP with one; wider is a new cell. */
const NO_SPACE_GAP = 0.15;
const CELL_GAP = 0.6;
/** A heading's other line (a two-line or group heading) is at most this many font sizes away. */
const NEAR_LINE = 1.6;
/** The first line under a heading is at most this many font sizes below it. */
const UNDER_LINE = 3;
/** Furniture repeats at about the same height: within this share of a font size, and at least 2 points. */
const SAME_HEIGHT = 0.5;
const SAME_HEIGHT_MIN_POINTS = 2;
/** A number ending this close to a column's edge can't be told which column it is in. */
const EDGE_POINTS = 2;
/** Text with more than this share of its width across a column's edge straddles it. */
const STRADDLE_SHARE = 0.25;
/** A label line has at least this many cells and no number. */
const MIN_LABELS = 3;

const DIGIT = /\p{Nd}/u;
const DATE_SHAPED = /\p{Nd}{1,4}[./-]\p{Nd}{1,2}[./-]\p{Nd}{1,4}/gu;
/** A decimal part of two or three digits, or groups of thousands. */
const AMOUNT_SHAPED = /\p{Nd}\.\p{Nd}{2,3}(?!\p{Nd})|\p{Nd},\p{Nd}{3}(?!\p{Nd})/u;
const NUMBER_ITEM = /^[(+-]?\p{Nd}[\p{Nd},.' ]*\)?(?:\s*(?:DR|CR)\.?)?$/iu;
const PAGE_NUMBER_LINE = [/^(?:page\s*)?\p{Nd}+(?:\s*(?:of|\/)\s*\p{Nd}+)?$/iu, /^-\s*\p{Nd}+\s*-$/u];
const DIGIT_RUN = /\p{Nd}+/gu;

interface Item {
  text: string;
  x0: number;
  x1: number;
  y: number;
  size: number;
}

interface CellBox {
  text: string;
  x0: number;
  x1: number;
}

interface Line {
  page: number;
  y: number;
  size: number;
  items: Item[];
  cells: CellBox[];
}

interface Column {
  text: string;
  x0: number;
  x1: number;
}

interface Heading {
  page: number;
  /** Indexes of the block's lines in their page's lines, top first. */
  lines: number[];
  columns: Column[];
  labels: string;
  run: number;
}

function median(values: readonly number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? fallback;
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function byPosition(a: Item, b: Item): number {
  return a.y - b.y || a.x0 - b.x0 || compareText(a.text, b.text);
}

function usableItems(page: PlacedPage): Item[] {
  const items = page.items
    .filter(
      (t) =>
        !t.rotated &&
        t.text.trim() !== '' &&
        t.fontSize >= MIN_FONT_SIZE &&
        t.x + t.width > 0 &&
        t.x < page.width &&
        t.y > 0 &&
        t.y <= page.height,
    )
    .map((t) => ({ text: t.text, x0: t.x, x1: t.x + t.width, y: t.y, size: t.fontSize }))
    .toSorted(byPosition);
  const kept: Item[] = [];
  for (const item of items) {
    const twin = kept.some(
      (k) =>
        k.text === item.text &&
        Math.abs(k.x0 - item.x0) <= FAKE_BOLD_POINTS &&
        Math.abs(k.y - item.y) <= FAKE_BOLD_POINTS,
    );
    if (!twin) kept.push(item);
  }
  return kept;
}

/** Joins items left to right: no space when touching, one space a word apart. */
function joinItems(items: readonly Item[]): string {
  let text = '';
  let last: Item | null = null;
  for (const item of items) {
    const em = item.size;
    const gap = last === null ? 0 : item.x0 - last.x1;
    text += last !== null && gap >= NO_SPACE_GAP * em ? ` ${item.text}` : item.text;
    last = item;
  }
  return collapseSpaces(text).trim();
}

function cellsOf(items: readonly Item[]): CellBox[] {
  const groups: Item[][] = [];
  for (const item of items) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group !== undefined && last !== undefined && item.x0 - last.x1 < CELL_GAP * item.size) {
      group.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups.map((g) => ({
    text: joinItems(g),
    x0: Math.min(...g.map((i) => i.x0)),
    x1: Math.max(...g.map((i) => i.x1)),
  }));
}

function linesOf(items: readonly Item[], page: number): Line[] {
  const typical = median(
    items.map((i) => i.size),
    10,
  );
  const groups: Item[][] = [];
  for (const item of items) {
    const group = groups.at(-1);
    const first = group?.[0];
    if (group !== undefined && first !== undefined && item.y - first.y <= SAME_LINE * typical) {
      group.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups.map((g) => {
    const sorted = g.toSorted((a, b) => a.x0 - b.x0 || compareText(a.text, b.text));
    return {
      page,
      y: g[0]?.y ?? 0,
      size: median(
        g.map((i) => i.size),
        typical,
      ),
      items: sorted,
      cells: cellsOf(sorted),
    };
  });
}

function lineText(line: Line): string {
  return line.cells.map((c) => c.text).join(' | ');
}

function hasDigit(line: Line): boolean {
  return line.cells.some((c) => DIGIT.test(c.text));
}

function hasAmount(line: Line): boolean {
  return AMOUNT_SHAPED.test(lineText(line).replaceAll(DATE_SHAPED, ' '));
}

function hasDate(line: Line): boolean {
  return new RegExp(DATE_SHAPED.source, 'u').test(lineText(line));
}

function isLabelLine(line: Line): boolean {
  return line.cells.length >= MIN_LABELS && !hasDigit(line);
}

function near(upper: Line | undefined, lower: Line | undefined): boolean {
  return (
    upper !== undefined &&
    lower !== undefined &&
    lower.y - upper.y <= NEAR_LINE * Math.max(upper.size, lower.size)
  );
}

function under(upper: Line | undefined, lower: Line | undefined): boolean {
  return (
    upper !== undefined &&
    lower !== undefined &&
    lower.y - upper.y <= UNDER_LINE * Math.max(upper.size, lower.size)
  );
}

function overlaps(a: CellBox, b: CellBox): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1;
}

/**
 * The columns of a heading block: a cell over several cells of another line (a group heading) puts
 * its words before (or after) each of theirs; cells over one another join into one column.
 */
function columnsOf(block: readonly Line[]): Column[] {
  const spanning = (cell: CellBox, own: Line) =>
    block.some((other) => other !== own && other.cells.filter((c) => overlaps(c, cell)).length >= 2);
  const plain: { cell: CellBox; at: number }[] = [];
  const spans: { cell: CellBox; at: number }[] = [];
  for (const [at, line] of block.entries()) {
    for (const cell of line.cells) (spanning(cell, line) ? spans : plain).push({ cell, at });
  }
  const columns: { parts: { cell: CellBox; at: number }[]; x0: number; x1: number }[] = [];
  for (const entry of plain.toSorted((a, b) => a.cell.x0 - b.cell.x0 || a.at - b.at)) {
    const column = columns.find((c) =>
      c.parts.some((p) => p.at !== entry.at && overlaps(p.cell, entry.cell)),
    );
    if (column === undefined) columns.push({ parts: [entry], x0: entry.cell.x0, x1: entry.cell.x1 });
    else {
      column.parts.push(entry);
      column.x0 = Math.min(column.x0, entry.cell.x0);
      column.x1 = Math.max(column.x1, entry.cell.x1);
    }
  }
  return columns
    .map((column) => {
      const box = { text: '', x0: column.x0, x1: column.x1 };
      const words = [...column.parts, ...spans.filter((s) => overlaps(s.cell, box))]
        .toSorted((a, b) => a.at - b.at)
        .map((p) => p.cell.text);
      return { text: collapseSpaces(words.join(' ')).trim(), x0: column.x0, x1: column.x1 };
    })
    .toSorted((a, b) => a.x0 - b.x0);
}

function labelsOf(columns: readonly Column[]): string {
  return columns.map((c) => collapseSpaces(c.text).toLowerCase()).join('\u0000');
}

/**
 * Whether a label line heads what follows: a line with a number under it, or a second line of
 * labels with no number and then one (`twoLines`).
 */
function blockShape(line: Line, next: Line | undefined, after: Line | undefined): 'one' | 'two' | null {
  if (next === undefined) return null;
  if (under(line, next) && hasDigit(next)) return 'one';
  if (near(line, next) && !hasDigit(next) && after !== undefined && under(next, after) && hasDigit(after)) {
    return 'two';
  }
  return null;
}

/** The heading blocks of one page: a label line with a line holding a number under it, and its near lines with no number. */
function headingsOf(lines: readonly Line[], page: number): Heading[] {
  const found: Heading[] = [];
  const used = new Set<number>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined || used.has(i) || !isLabelLine(line)) continue;
    const shape = blockShape(line, lines[i + 1], lines[i + 2]);
    if (shape === null) continue;
    const block = shape === 'two' ? [i, i + 1] : [i];
    const firstUnder = i + block.length;
    const above = lines[i - 1];
    if (above !== undefined && !used.has(i - 1) && !hasDigit(above) && near(above, line)) {
      block.unshift(i - 1);
    }
    for (const at of block) used.add(at);
    const columns = columnsOf(block.map((at) => lines[at]).filter((l) => l !== undefined));
    found.push({ page, lines: block, columns, labels: labelsOf(columns), run: firstUnder });
  }
  // Each heading's run: the lines with a number under it, until the next heading or the page's end.
  for (const [k, h] of found.entries()) {
    const end = found[k + 1]?.lines[0] ?? lines.length;
    h.run = lines.slice(h.run, end).filter((l) => hasDigit(l)).length;
  }
  return found;
}

/** What may touch a page number for it to stand alone: not a letter, digit or date separator. */
const NOT_ALONE = String.raw`[\p{L}\p{N}/.,-]`;

/**
 * The page's own number where it stands alone: "5", "5/6", "Page 5 of 6". Never a digit run
 * inside another token, so "5/11/2026" on page 5 stays itself.
 */
function pageNumberOf(pageNumber: number, pageCount: number): RegExp {
  const number = `(?:page\\s*)?${pageNumber}(?:\\s*(?:of|/)\\s*${pageCount})?`;
  return new RegExp(`(?<!${NOT_ALONE})${number}(?!${NOT_ALONE})`, 'giu');
}

/** The word that ends a text (a full stop after it allowed), and the word that starts one. */
const WORD_BEFORE = new RegExp(String.raw`(?<word>${LETTER_WORD.source})\.?\s+$`, 'u');
const WORD_AFTER = new RegExp(String.raw`^\s+(?<word>${LETTER_WORD.source})`, 'u');

/**
 * The word just before `at`, and the word just after `end`, across spaces: letters and marks, a
 * joiner inside them included, so Sinhala April or Thursday is read whole.
 */
function wordsAround(text: string, at: number, end: number): [string, string] {
  const before = WORD_BEFORE.exec(text.slice(0, at))?.groups?.word ?? '';
  const after = WORD_AFTER.exec(text.slice(end))?.groups?.word ?? '';
  return [before, after];
}

/**
 * The line with the page's own number set aside where it stands alone: never inside a date, so
 * "5 Nov 2026" or "Nov 5 2026" on page 5 stays itself (a month or weekday name beside it, in any
 * language the sample knows).
 */
function furnitureKey(line: Line, pageNumber: number, pageCount: number): string {
  return lineText(line).replaceAll(
    pageNumberOf(pageNumber, pageCount),
    (found: string, at: number, text: string) => {
      const [before, after] = wordsAround(text, at, at + found.length);
      return isDateName(before) || isDateName(after) ? found : '#';
    },
  );
}

function isPageNumberLine(line: Line): boolean {
  const text = collapseSpaces(lineText(line).replaceAll(' | ', ' ')).trim();
  return PAGE_NUMBER_LINE.some((shape) => shape.test(text));
}

function maskedKey(line: Line): string {
  return lineText(line).replaceAll(DIGIT_RUN, '#');
}

interface Cut {
  cells: string[];
  unclear: boolean;
}

/**
 * A line cut into a heading's columns. A number ending within EDGE_POINTS of a column's edge, or,
 * on a payment's line (one with a date), text a quarter across an edge, makes the line unclear.
 * Text elsewhere can't move an amount (numbers go by their right edge), so a label spanning two
 * columns ("Closing Balance:" under Date and Value Date) is read as it is.
 */
function cutInto(line: Line, columns: readonly Column[]): Cut {
  const payment = hasDate(line);
  const edges = columns.slice(1).map((c, k) => ((columns[k]?.x1 ?? c.x0) + c.x0) / 2);
  const bandOf = (x: number) => edges.filter((e) => x >= e).length;
  const buckets: Item[][] = columns.map(() => []);
  let unclear = false;
  for (const item of line.items) {
    if (NUMBER_ITEM.test(item.text.trim())) {
      if (edges.some((e) => Math.abs(item.x1 - e) <= EDGE_POINTS)) unclear = true;
      buckets[bandOf(item.x1)]?.push(item);
    } else {
      const width = item.x1 - item.x0;
      const crossed = edges.filter(
        (e) => e > item.x0 && e < item.x1 && Math.min(e - item.x0, item.x1 - e) > STRADDLE_SHARE * width,
      );
      if (payment && crossed.length > 0) unclear = true;
      buckets[bandOf((item.x0 + item.x1) / 2)]?.push(item);
    }
  }
  return { cells: buckets.map((b) => joinItems(b)), unclear };
}

interface PageLines {
  lines: Line[];
  headings: Heading[];
}

function tableHeading(pages: readonly PageLines[]): Heading | null {
  let best: Heading | null = null;
  for (const { headings } of pages) {
    for (const h of headings) if (best === null || h.run > best.run) best = h;
  }
  if (best === null || best.run === 0) return null;
  const { labels } = best;
  for (const { headings } of pages) {
    const first = headings.find((h) => h.labels === labels);
    if (first !== undefined) return first;
  }
  return best;
}

/**
 * Never furniture: the table heading's block and its repeats, every line before the heading's first
 * appearance, and a line with a decimal or grouped amount.
 */
function exemptFromFurniture(pages: readonly PageLines[], table: Heading | null): Set<Line> {
  const exempt = new Set<Line>();
  const top = table === null ? undefined : pages[table.page]?.lines[table.lines[0] ?? 0];
  for (const [p, { lines, headings }] of pages.entries()) {
    const blocks = table === null ? [] : headings.filter((h) => h.labels === table.labels);
    for (const at of blocks.flatMap((h) => h.lines)) {
      const line = lines[at];
      if (line !== undefined) exempt.add(line);
    }
    for (const line of lines) {
      const before =
        table !== null && (p < table.page || (p === table.page && top !== undefined && line.y < top.y));
      if (before || hasAmount(line)) exempt.add(line);
    }
  }
  return exempt;
}

/** Lines that repeat, identical apart from page numbers, at about the same height on another page. */
function furnitureOf(pages: readonly PageLines[], table: Heading | null): Set<Line> {
  const pageCount = pages.length;
  const keyed = pages.flatMap(({ lines }, p) =>
    lines.map((line) => ({ line, raw: lineText(line), key: furnitureKey(line, p + 1, pageCount) })),
  );
  const exempt = exemptFromFurniture(pages, table);
  const furniture = new Set<Line>();
  for (const { line, raw, key } of keyed) {
    if (exempt.has(line)) continue;
    const tolerance = Math.max(SAME_HEIGHT_MIN_POINTS, SAME_HEIGHT * line.size);
    // The same text, or the same once each page's own number and count are set aside: "1 Sample
    // Road" on pages 1 and 2 is the same line even though page 1's number is 1.
    const twin = keyed.some(
      (other) =>
        other.line.page !== line.page &&
        (other.raw === raw || other.key === key) &&
        Math.abs(other.line.y - line.y) <= tolerance,
    );
    if (twin) furniture.add(line);
  }
  return furniture;
}

/** The last kept line of each page, when the same masked line with amounts and no date ends two or more pages. */
function repeatedPageTotals(pages: readonly PageLines[], dropped: ReadonlySet<Line>): Set<Line> {
  const bottoms = pages
    .map(({ lines }) => lines.findLast((l) => !dropped.has(l)))
    .filter((l): l is Line => l !== undefined && hasAmount(l) && !hasDate(l));
  const marked = new Set<Line>();
  for (const line of bottoms) {
    const key = maskedKey(line);
    if (bottoms.filter((b) => maskedKey(b) === key).length >= 2) marked.add(line);
  }
  return marked;
}

function isDropped(line: Line | undefined, dropped: ReadonlySet<Line>): boolean {
  return line !== undefined && dropped.has(line);
}

/** The sheet of a PDF's pages: see the module comment and docs/learned-formats.md §7.1. */
export function pdfSheet(placed: readonly PlacedPage[]): PdfSheet {
  const pages: PageLines[] = placed.map((page, p) => {
    const lines = linesOf(usableItems(page), p);
    return { lines, headings: headingsOf(lines, p) };
  });
  const table = tableHeading(pages);
  const furniture = furnitureOf(pages, table);
  const shapes = new Set(pages.flatMap(({ lines }) => lines.filter((l) => isPageNumberLine(l))));
  const dropped = new Set([...furniture, ...shapes]);
  const totals = repeatedPageTotals(pages, dropped);

  const sheet: PdfSheet = {
    rows: [],
    pageStarts: [],
    headingRow: null,
    unclearRows: [],
    pageTotalRows: [],
    dropped: [],
  };
  for (const [p, { lines, headings }] of pages.entries()) {
    sheet.pageStarts.push(sheet.rows.length);
    // Furniture is dropped before headings set columns: a repeated footer over a page number is no heading.
    const live = headings.filter((h) => !h.lines.some((at) => isDropped(lines[at], dropped)));
    const blockAt = new Map(live.map((h) => [h.lines[0] ?? -1, h]));
    const inBlock = new Set(live.flatMap((h) => h.lines));
    // After the table's page, a page's lines take the table heading's columns until a heading of
    // its own: payments continued above a later "Summary" keep their blank cells.
    let columns: Column[] | null = table !== null && p > table.page ? table.columns : null;
    for (const [at, line] of lines.entries()) {
      const heading = blockAt.get(at);
      if (heading !== undefined) {
        if (heading === table) sheet.headingRow = sheet.rows.length;
        ({ columns } = heading);
        sheet.rows.push(columns.map((c) => c.text));
        continue;
      }
      if (inBlock.has(at)) continue;
      if (dropped.has(line)) {
        const couldHidePayment = DIGIT.test(furnitureKey(line, p + 1, pages.length));
        sheet.dropped.push({ page: p, afterRow: sheet.rows.length - 1, couldHidePayment });
        continue;
      }
      const row = sheet.rows.length;
      if (columns === null) sheet.rows.push(line.cells.map((c) => c.text));
      else {
        const cut = cutInto(line, columns);
        sheet.rows.push(cut.cells);
        if (cut.unclear) sheet.unclearRows.push(row);
      }
      if (totals.has(line)) sheet.pageTotalRows.push(row);
    }
  }
  return sheet;
}
