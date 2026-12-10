/**
 * Reading a PDF statement's text layer (docs/learned-formats.md §7.1, §7.2, D-135): the size and
 * picture checks before PDF.js opens the file, one document opened with explicit options the same
 * in Node and Deno, our own page loop (text and operator list, `cleanup()` after each page,
 * `destroy()` at the end), and what each page is: text, a scan, blank, or text with hidden text.
 * Then the pages become one sheet (`pdf-table.ts`). Only this module touches PDF.js, and only
 * when a PDF arrives. Never throws.
 */
import { MAX_PICTURE_PIXELS, scanPictures } from './pdf-scan.ts';
import type { PictureScan } from './pdf-scan.ts';
import { pdfSheet } from './pdf-table.ts';
import type { PdfSheet, PlacedPage, PlacedText } from './pdf-table.ts';
import type { PdfFailure } from './table.ts';

export { PDF_READER } from './pdf-table.ts';

/** One limit for the web, the app API and MCP (§6), set from the Deno measurement. */
export const PDF_LIMITS = Object.freeze({ maxPages: 25 });

/** A page showing fewer characters than this, under pictures covering most of it, is a scan. */
export const SCAN_TEXT_LIMIT = 40;
/** "Most of a page". */
export const MOST_OF_PAGE = 0.5;

export type { PdfFailure } from './table.ts';

export type PdfTableRead =
  | { ok: true; sheet: PdfSheet; pageCount: number }
  | { ok: false; failure: PdfFailure; detail: string };

export interface PageMeasure {
  /** Characters drawn visibly, white space aside. */
  shown: number;
  /** Characters drawn invisibly (text rendering mode 3 or 7). */
  hidden: number;
  /** Pictures drawn, and the share of the page they cover (0 to 1). */
  pictures: number;
  coverage: number;
}

export type PageKind = 'text' | 'scan' | 'scan_like' | 'blank' | 'hidden';

/** What a page is, from its measure (§7.2). Pure. */
export function pageKind(m: PageMeasure): PageKind {
  const mostlyPictures = m.coverage > MOST_OF_PAGE;
  if (m.hidden > 0) return mostlyPictures ? 'scan' : 'hidden';
  if (m.shown === 0) return m.pictures === 0 ? 'blank' : 'scan';
  if (mostlyPictures && m.shown < SCAN_TEXT_LIMIT) return 'scan_like';
  return 'text';
}

/**
 * What the file is, from its pages' kinds read so far (§7.2): null while undecided, else a failure.
 * A page that looks like a scan but shows some text may only be the last page that isn't blank.
 */
export function decideSoFar(kinds: readonly PageKind[], complete: boolean): PdfFailure | null {
  if (kinds.includes('hidden')) return 'hidden_text';
  const textSeen = kinds.includes('text');
  const scanAt = kinds.indexOf('scan');
  if (scanAt !== -1) return textSeen ? 'mixed' : 'scan';
  const likeAt = kinds.indexOf('scan_like');
  if (likeAt !== -1 && kinds.slice(likeAt + 1).some((k) => k !== 'blank')) return textSeen ? 'mixed' : 'scan';
  if (complete && !textSeen) return kinds.includes('scan_like') ? 'scan' : 'no_text';
  return null;
}

const STOP_ON_ERRORS = {
  useSystemFonts: false,
  disableFontFace: true,
  isEvalSupported: false,
  useWasm: false,
  useWorkerFetch: false,
  isOffscreenCanvasSupported: false,
  isImageDecoderSupported: false,
  disableAutoFetch: true,
  disableStream: true,
  disableRange: true,
  enableXfa: false,
  stopAtErrors: true,
  maxImageSize: MAX_PICTURE_PIXELS,
  verbosity: 0,
} as const;

type Matrix = readonly [number, number, number, number, number, number];

function multiply(outer: Matrix, inner: readonly number[]): Matrix {
  const [a, b, c, d, e, f] = outer;
  const [a2 = 1, b2 = 0, c2 = 0, d2 = 1, e2 = 0, f2 = 0] = inner;
  return [
    a * a2 + c * b2,
    b * a2 + d * b2,
    a * c2 + c * d2,
    b * c2 + d * d2,
    a * e2 + c * f2 + e,
    b * e2 + d * f2 + f,
  ];
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function unitSquare(m: Matrix): Box {
  const [a, b, c, d, e, f] = m;
  const xs = [e, a + e, c + e, a + c + e];
  const ys = [f, b + f, d + f, b + d + f];
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The share of `view` the union of `boxes` covers, exactly (slabs between box edges). */
export function coverageOf(boxes: readonly Box[], view: Box): number {
  const area = (view.x1 - view.x0) * (view.y1 - view.y0);
  if (area <= 0) return 0;
  const clipped = boxes
    .map((b) => ({
      x0: Math.max(b.x0, view.x0),
      x1: Math.min(b.x1, view.x1),
      y0: Math.max(b.y0, view.y0),
      y1: Math.min(b.y1, view.y1),
    }))
    .filter((b) => b.x0 < b.x1 && b.y0 < b.y1);
  const edges = [...new Set(clipped.flatMap((b) => [b.x0, b.x1]))].toSorted((p, q) => p - q);
  let covered = 0;
  for (const [i, left] of edges.entries()) {
    const right = edges[i + 1];
    if (right === undefined) break;
    const spans = clipped.filter((b) => b.x0 <= left && b.x1 >= right).toSorted((p, q) => p.y0 - q.y0);
    let height = 0;
    let top = Number.NEGATIVE_INFINITY;
    for (const span of spans) {
      const start = Math.max(span.y0, top);
      if (span.y1 > start) {
        height += span.y1 - start;
        top = span.y1;
      }
    }
    covered += height * (right - left);
  }
  return covered / area;
}

interface PdfJsOps {
  save: number;
  restore: number;
  transform: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  setTextRenderingMode: number;
  showText: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  paintImageMaskXObject: number;
}

interface OperatorList {
  fnArray: number[];
  argsArray: unknown[][];
}

const WHITE_SPACE = /\s/gu;

/** Characters (code points) in a text. */
function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** The numbers of a PDF.js argument list (a matrix), anything else read as 0. */
function numbers(values: readonly unknown[]): number[] {
  return values.map((v) => (typeof v === 'number' ? v : 0));
}

function glyphText(glyphs: unknown): string {
  if (!Array.isArray(glyphs)) return '';
  return glyphs
    .map((g: unknown) =>
      typeof g === 'object' && g !== null && 'unicode' in g && typeof g.unicode === 'string' ? g.unicode : '',
    )
    .join('');
}

/** Characters shown and hidden, and pictures, from a page's operator list. Pure. */
export function measureOperators(list: OperatorList, ops: PdfJsOps, view: Box): PageMeasure {
  const stack: { m: Matrix; mode: number }[] = [];
  let state = { m: [1, 0, 0, 1, 0, 0] as Matrix, mode: 0 };
  let shown = 0;
  let hidden = 0;
  const boxes: Box[] = [];
  for (const [i, fn] of list.fnArray.entries()) {
    const args = list.argsArray[i] ?? [];
    if (fn === ops.save) {
      stack.push(state);
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) {
      state = stack.pop() ?? state;
    } else if (fn === ops.transform) {
      state = { ...state, m: multiply(state.m, numbers(args)) };
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(state);
      const [form] = args;
      if (Array.isArray(form)) state = { ...state, m: multiply(state.m, numbers(form)) };
    } else if (fn === ops.setTextRenderingMode) {
      state = { ...state, mode: typeof args[0] === 'number' ? args[0] : 0 };
    } else if (fn === ops.showText) {
      const count = codePoints(glyphText(args[0]).replaceAll(WHITE_SPACE, ''));
      if (state.mode === 3 || state.mode === 7) hidden += count;
      else shown += count;
    } else if (
      fn === ops.paintImageXObject ||
      fn === ops.paintInlineImageXObject ||
      fn === ops.paintImageMaskXObject
    ) {
      boxes.push(unitSquare(state.m));
    }
  }
  return { shown, hidden, pictures: boxes.length, coverage: coverageOf(boxes, view) };
}

interface TextItem {
  str: string;
  transform: number[];
  width: number;
}

function isTextItem(item: unknown): item is TextItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof item.str === 'string' &&
    'transform' in item &&
    Array.isArray(item.transform) &&
    'width' in item &&
    typeof item.width === 'number'
  );
}

function toMatrix(m: readonly number[]): Matrix {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  return [a, b, c, d, e, f];
}

/** A text item placed in display space (x right, y down, after /Rotate), its text in NFKC form. */
export function placeItem(item: TextItem, viewport: Matrix): PlacedText {
  const [a, b, c, d, e, f] = multiply(viewport, item.transform);
  const size = Math.hypot(c, d);
  const rotated = a <= 0 || Math.abs(b) > 0.01 * Math.hypot(a, b) || Math.abs(c) > 0.01 * size;
  return { text: item.str.normalize('NFKC'), x: e, y: f, width: item.width, fontSize: size, rotated };
}

/** Characters in the text content, white space aside, as drawn (before any normalising). */
export function contentCharacters(items: readonly TextItem[]): number {
  return items.reduce((n, item) => n + codePoints(item.str.replaceAll(WHITE_SPACE, '')), 0);
}

function passwordFailure(error: unknown): PdfFailure | null {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('name' in error) ||
    error.name !== 'PasswordException'
  ) {
    return null;
  }
  // PDF.js: 1 needs a password, 2 the password given is wrong.
  return 'code' in error && error.code === 2 ? 'wrong_password' : 'locked';
}

function failed(failure: PdfFailure, detail: string): PdfTableRead {
  return { ok: false, failure, detail };
}

interface Loaded {
  pages: PlacedPage[];
  kinds: PageKind[];
}

/** The part of PDF.js this module uses; the real one comes from `unpdf`, a stand-in in tests. */
export interface PdfJs {
  OPS: PdfJsOps;
  getDocument: (params: Record<string, unknown>) => {
    promise: Promise<{ numPages: number; getPage: (n: number) => Promise<PdfJsPage> }>;
    destroy: () => Promise<void>;
  };
}

export interface PdfJsPage {
  view: number[];
  getViewport: (params: { scale: number }) => { width: number; height: number; transform: number[] };
  getTextContent: (params: { disableNormalization: boolean }) => Promise<{ items: unknown[] }>;
  getOperatorList: () => Promise<OperatorList>;
  cleanup: () => unknown;
}

/** PDF.js from `unpdf`, imported only when a PDF arrives. */
export async function loadPdfJs(): Promise<PdfJs> {
  const { getResolvedPDFJS } = await import('unpdf');
  return getResolvedPDFJS();
}

/**
 * The PDF's pages, placed, with what each is; stops at the first page that settles the file as a
 * scan or a refusal. Throws only what PDF.js throws (mapped by the caller).
 */
async function loadPages(
  bytes: Uint8Array,
  opts: { password?: string; maxPages: number; pdfjs: () => Promise<PdfJs> },
): Promise<Loaded | PdfTableRead> {
  const pdfjs = await opts.pdfjs();
  const ops = pdfjs.OPS;
  const task = pdfjs.getDocument({
    ...STOP_ON_ERRORS,
    // PDF.js takes the buffer over: give it a copy.
    data: new Uint8Array(bytes),
    ...(opts.password === undefined ? {} : { password: opts.password }),
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > opts.maxPages) return failed('too_many_pages', `${doc.numPages} pages`);
    const pages: PlacedPage[] = [];
    const kinds: PageKind[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      // One page at a time, on purpose: reading stops at the first page that settles the file.
      // oxlint-disable-next-line no-await-in-loop -- pages are read in order, one at a time
      const page = await doc.getPage(n);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view;
        // oxlint-disable-next-line no-await-in-loop -- pages are read in order, one at a time
        const [content, list] = await Promise.all([
          page.getTextContent({ disableNormalization: true }),
          page.getOperatorList(),
        ]);
        const measure = measureOperators(list, ops, { x0, y0, x1, y1 });
        const textItems = content.items.filter((i) => isTextItem(i));
        // PDF.js can stop drawing a page without an error (an inline picture over the limit): then
        // the drawing shows fewer characters than the page's text, and the page can't be trusted.
        // (The text leaves out what lies outside the page, so the drawing may show more.)
        if (measure.shown + measure.hidden < contentCharacters(textItems)) {
          return failed('unreadable', `page ${n}: its text and its drawing disagree`);
        }
        const kind = pageKind(measure);
        kinds.push(kind);
        const items = textItems.map((i) => placeItem(i, toMatrix(viewport.transform)));
        pages.push({ width: viewport.width, height: viewport.height, items: kind === 'blank' ? [] : items });
      } finally {
        page.cleanup();
      }
      const early = decideSoFar(kinds, false);
      if (early !== null) return failed(early, `page ${n}`);
    }
    return { pages, kinds };
  } finally {
    await task.destroy();
  }
}

/**
 * Blank pages are allowed only before the table heading's page and after the last text page;
 * those after it count as dropped after the last row (§4).
 */
function withBlankPages(sheet: PdfSheet, kinds: readonly PageKind[]): PdfTableRead | null {
  const headingPage =
    sheet.headingRow === null
      ? 0
      : sheet.pageStarts.findLastIndex((start) => start <= (sheet.headingRow ?? 0));
  const lastText = kinds.findLastIndex((k) => k === 'text' || k === 'scan_like');
  for (const [p, kind] of kinds.entries()) {
    if (kind !== 'blank') continue;
    // A blank page may be one whose only picture PDF.js dropped: it could have held payments.
    if (p > lastText) {
      sheet.dropped.push({ page: p, afterRow: sheet.rows.length - 1, couldHidePayment: true });
    } else if (p >= headingPage) {
      return failed('blank_page', `page ${p + 1}`);
    }
  }
  return null;
}

/** A PDF statement as one sheet, or why it can't be read. Never throws. */
export async function readPdfTable(
  bytes: Uint8Array,
  opts: {
    password?: string;
    maxPages?: number;
    pdfjs?: () => Promise<PdfJs>;
    /** The byte scan; tests pass one that throws, to hold the read to never throwing. */
    scan?: (bytes: Uint8Array) => PictureScan;
  } = {},
): Promise<PdfTableRead> {
  try {
    // Inside the try, as everything is: a file the scan can't take is unreadable, never a throw.
    const scan = (opts.scan ?? scanPictures)(bytes);
    if (scan !== 'ok') return failed('picture', scan);
    const loaded = await loadPages(bytes, {
      ...(opts.password === undefined ? {} : { password: opts.password }),
      maxPages: opts.maxPages ?? PDF_LIMITS.maxPages,
      pdfjs: opts.pdfjs ?? loadPdfJs,
    });
    if ('ok' in loaded) return loaded;
    const decided = decideSoFar(loaded.kinds, true);
    if (decided !== null) return failed(decided, 'file');
    const sheet = pdfSheet(loaded.pages);
    const blanks = withBlankPages(sheet, loaded.kinds);
    if (blanks !== null) return blanks;
    return { ok: true, sheet, pageCount: loaded.pages.length };
  } catch (error) {
    const password = passwordFailure(error);
    if (password !== null) return failed(password, password);
    return failed('unreadable', error instanceof Error ? error.message.slice(0, 120) : 'unreadable');
  }
}
