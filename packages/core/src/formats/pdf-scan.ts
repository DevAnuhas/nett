/**
 * The pictures a PDF declares, read from its raw bytes before PDF.js opens it
 * (docs/learned-formats.md §7.1). PDF.js removes a picture whose size is missing or not a number
 * with only a warning, whatever the options, so the scan refuses one; it refuses a picture over the
 * limit too, and a file whose pictures declare more than a budget in all. An image is a stream,
 * whose dictionary a conforming file writes in the raw bytes, where the scan reads it, even in a
 * locked file (only strings and stream data are encrypted).
 *
 * Every verdict is advisory, the no-size refusal included: a scan from start to end can't follow a
 * file desynchronised on purpose while PDF.js reads by offset. A `stream` keyword counts only after
 * a `>>`, yet a `>>` that closes nothing, or an empty dictionary, still hides what follows from the
 * scan up to the next `endstream`; a picture inside an object stream is compressed data it never
 * opens; inline pictures in a page's content are out of its reach. What stands behind it: PDF.js
 * refuses any one picture over `maxImageSize` with `stopAtErrors`; a page that loses its only
 * picture reads as blank, which the page rules refuse or report (§7.2); a picture is never read as
 * rows, so a page with text reads the same without it, though a short page in the middle that
 * would be refused as a scan is then read as text; and the PDF function's own worker is the
 * backstop for time and memory.
 *
 * The scan's own memory doesn't grow with the file: a dictionary keeps only the keys judge() reads,
 * two tokens of each value at most, and at most MAX_DEPTH dictionaries are open at once. Pure,
 * never throws: a token of any length is read without building it as one string.
 */

/** The largest picture Nett lets PDF.js decode: width times height. */
export const MAX_PICTURE_PIXELS = 16_000_000;

/**
 * The most pixels the file's pictures may declare in all. A 25-page statement with a 600 × 200
 * logo on every page declares about 3 million; 25 pictures of 16 million exhaust a worker.
 */
export const MAX_FILE_PIXELS = 40_000_000;

/** Longer than any name or keyword the scan looks for: such a token is skipped, never decoded. */
const MAX_TOKEN_BYTES = 1024;

/** The most dictionaries inside each other the scan follows; real files nest a handful. */
export const MAX_DEPTH = 32;

export type PictureScan =
  | 'ok'
  | 'too_large'
  | 'no_size'
  | 'too_many_pixels'
  /** A `stream` keyword that doesn't follow its dictionary's `>>`. */
  | 'unexpected_stream'
  /** Dictionaries nested deeper than MAX_DEPTH. */
  | 'too_deep';

/** One token of the raw bytes, as the scan reads it. */
export type Token =
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'name'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'other' }
  | { kind: 'stream' };

/** Byte values of PDF's white space and delimiters (ISO 32000 §7.2.2). */
const NUL = 0;
const TAB = 9;
const LF = 10;
const FF = 12;
const CR = 13;
const SPACE = 32;
const PERCENT = 37;
const PAREN_OPEN = 40;
const PAREN_CLOSE = 41;
const SLASH = 47;
const LESS = 60;
const GREATER = 62;
const BRACKET_OPEN = 91;
const BACKSLASH = 92;
const BRACKET_CLOSE = 93;
const BRACE_OPEN = 123;
const BRACE_CLOSE = 125;

const WHITE = new Set([NUL, TAB, LF, FF, CR, SPACE]);
const DELIMITERS = new Set([
  PAREN_OPEN,
  PAREN_CLOSE,
  LESS,
  GREATER,
  BRACKET_OPEN,
  BRACKET_CLOSE,
  BRACE_OPEN,
  BRACE_CLOSE,
  SLASH,
  PERCENT,
]);

function isRegular(b: number | undefined): boolean {
  return b !== undefined && !WHITE.has(b) && !DELIMITERS.has(b);
}

/** A name's characters, its #XX escapes decoded (/Im#61ge is /Image). */
function decodeName(raw: string): string {
  return raw.replaceAll(/#(?<code>[0-9A-Fa-f]{2})/gu, (_, code: string) =>
    String.fromCodePoint(Number.parseInt(code, 16)),
  );
}

/** Skips a literal string from its '(' and returns the index after its ')'. */
function skipLiteral(bytes: Uint8Array, start: number): number {
  let depth = 0;
  for (let i = start; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === BACKSLASH) {
      i += 1;
    } else if (b === PAREN_OPEN) {
      depth += 1;
    } else if (b === PAREN_CLOSE) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return bytes.length;
}

/** Skips a stream's data from just after its 'stream' keyword, past its 'endstream'. */
function skipStream(bytes: Uint8Array, start: number): number {
  const end = 'endstream';
  for (let i = start; i <= bytes.length - end.length; i += 1) {
    let match = true;
    for (let k = 0; k < end.length; k += 1) {
      if (bytes[i + k] !== end.codePointAt(k)) {
        match = false;
        break;
      }
    }
    if (match) return i + end.length;
  }
  return bytes.length;
}

/** The bytes from `from` to `to` as text, one character per byte (only ever a short token). */
function textOf(bytes: Uint8Array, from: number, to: number): string {
  let text = '';
  for (let i = from; i < to; i += 1) text += String.fromCodePoint(bytes[i] ?? 0);
  return text;
}

/**
 * A PDF number: a sign or none, then digits with one decimal point or none (`2`, `-3`, `1.`,
 * `.5`). Written so each word is read once: a shape whose digits could split between two runs
 * (`\d+\.?\d*`) backtracks over every split of a long word that fails at its end.
 */
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u;

/** Whether a word reads as a number. Exported for tests: in time linear in the word. */
export function isNumberWord(word: string): boolean {
  return NUMBER.test(word);
}

/** A name, or a keyword or number, from `start`: the token and the index after it. */
function readWord(bytes: Uint8Array, start: number): { token: Token; next: number } {
  const name = bytes[start] === SLASH;
  const from = name ? start + 1 : start;
  let j = from;
  while (isRegular(bytes[j])) j += 1;
  // Nothing the scan looks for is this long: skipped without building it.
  if (j - from > MAX_TOKEN_BYTES) return { token: { kind: 'other' }, next: j };
  if (name) return { token: { kind: 'name', value: decodeName(textOf(bytes, from, j)) }, next: j };
  const word = textOf(bytes, from, j);
  if (word === 'stream') return { token: { kind: 'stream' }, next: skipStream(bytes, j) };
  if (isNumberWord(word)) {
    return { token: { kind: 'number', value: Number(word) }, next: j };
  }
  return { token: { kind: 'other' }, next: j };
}

/** A string, a dictionary bracket or a hex string at `start`: the token and the index after it. */
function readDelimited(bytes: Uint8Array, start: number): { token: Token; next: number } {
  const b = bytes[start];
  if (b === PAREN_OPEN) return { token: { kind: 'other' }, next: skipLiteral(bytes, start) };
  if (b === LESS && bytes[start + 1] === LESS) return { token: { kind: 'open' }, next: start + 2 };
  if (b === GREATER && bytes[start + 1] === GREATER) return { token: { kind: 'close' }, next: start + 2 };
  if (b === LESS) {
    let j = start;
    while (j < bytes.length && bytes[j] !== GREATER) j += 1;
    return { token: { kind: 'other' }, next: j + 1 };
  }
  return { token: { kind: 'other' }, next: start + 1 };
}

function* tokens(bytes: Uint8Array): Generator<Token> {
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i] ?? 0;
    if (WHITE.has(b)) {
      i += 1;
    } else if (b === PERCENT) {
      while (i < bytes.length && bytes[i] !== LF && bytes[i] !== CR) i += 1;
    } else {
      const read = b === SLASH || isRegular(b) ? readWord(bytes, i) : readDelimited(bytes, i);
      i = read.next;
      yield read.token;
    }
  }
}

/** The keys judge() reads: the only ones a dictionary keeps. */
const JUDGED_KEYS: ReadonlySet<string> = new Set(['Subtype', 'Width', 'W', 'Height', 'H']);

/** The most tokens kept of one value: a size is one number, so a second shows it isn't one. */
const KEPT_TOKENS = 2;

/**
 * What the scan keeps of one dictionary while reading it: the values of JUDGED_KEYS only, at most
 * KEPT_TOKENS tokens each, whatever else the dictionary holds. Constant in size, so with at most
 * MAX_DEPTH of them open the scan's memory doesn't grow with the file.
 */
interface Dict {
  entries: Map<string, Token[]>;
  /** The key whose value is being read; null between entries. */
  key: string | null;
  /** Whether that value has had a token yet. */
  started: boolean;
}

function openDict(): Dict {
  return { entries: new Map(), key: null, started: false };
}

function value(dict: Dict, ...keys: string[]): number | null {
  for (const key of keys) {
    const found = dict.entries.get(key);
    if (found === undefined) continue;
    const [first, ...rest] = found;
    return first?.kind === 'number' && rest.length === 0 ? first.value : null;
  }
  return null;
}

/** A dictionary's verdict: not a picture (0 pixels), a picture's pixels, or why it is refused. */
function judge(dict: Dict): number | Exclude<PictureScan, 'ok' | 'too_many_pixels'> {
  const subtype = dict.entries.get('Subtype')?.[0];
  if (subtype?.kind !== 'name' || subtype.value !== 'Image') return 0;
  const width = value(dict, 'Width', 'W');
  const height = value(dict, 'Height', 'H');
  if (width === null || height === null || !(width > 0) || !(height > 0)) return 'no_size';
  const pixels = width * height;
  return pixels > MAX_PICTURE_PIXELS ? 'too_large' : pixels;
}

/** Keeps `token` as part of `key`'s value when judge() reads that key and the value has room. */
function keep(dict: Dict, key: string, token: Token): void {
  if (!JUDGED_KEYS.has(key)) return;
  const kept = dict.entries.get(key) ?? [];
  if (kept.length < KEPT_TOKENS) kept.push(token);
  dict.entries.set(key, kept);
}

/**
 * One token inside a dictionary: a key, or part of its value. A value is one token, or numbers
 * (`2`, or `12 0 R`): a name after numbers starts the next key. A dictionary inside is one token of
 * its parent's value (`other`). A key written twice keeps both values together, so a size given
 * twice is no size.
 */
function readEntry(dict: Dict, token: Token): void {
  if (dict.key === null || (token.kind === 'name' && dict.started)) {
    if (token.kind === 'name') {
      dict.key = token.value;
      dict.started = false;
    }
    return;
  }
  keep(dict, dict.key, token);
  dict.started = true;
  if (token.kind !== 'number') dict.key = null;
}

/**
 * What the scan keeps of one dictionary whose entries are `bytes` (what lies between its `<<` and
 * `>>`, with no dictionary inside): each key it keeps, with the tokens kept of its value. Exported
 * for tests: it stays this small however long the dictionary.
 */
export function keptOf(bytes: Uint8Array): ReadonlyMap<string, readonly Token[]> {
  const dict = openDict();
  for (const token of tokens(bytes)) {
    if (token.kind !== 'open' && token.kind !== 'close') readEntry(dict, token);
  }
  return dict.entries;
}

/**
 * 'ok' when every picture the file declares states its size as two positive numbers within
 * MAX_PICTURE_PIXELS, and all of them together within MAX_FILE_PIXELS; otherwise the first
 * problem found.
 */
export function scanPictures(bytes: Uint8Array): PictureScan {
  const stack: Dict[] = [];
  let pixels = 0;
  let previous: Token | null = null;
  for (const token of tokens(bytes)) {
    const top = stack.at(-1);
    if (token.kind === 'stream' && previous?.kind !== 'close') return 'unexpected_stream';
    previous = token;
    if (token.kind === 'open') {
      if (stack.length >= MAX_DEPTH) return 'too_deep';
      if (top !== undefined) readEntry(top, { kind: 'other' });
      stack.push(openDict());
    } else if (token.kind === 'close') {
      const done = stack.pop();
      if (done !== undefined) {
        const verdict = judge(done);
        if (typeof verdict !== 'number') return verdict;
        pixels += verdict;
        if (pixels > MAX_FILE_PIXELS) return 'too_many_pixels';
      }
    } else if (top !== undefined) {
      readEntry(top, token);
    }
  }
  return 'ok';
}
