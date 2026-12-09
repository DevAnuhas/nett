/**
 * The pictures a PDF declares, read from its raw bytes before PDF.js opens it
 * (docs/learned-formats.md §7.1). PDF.js removes a picture whose size is missing or not a number
 * with only a warning, whatever the options, so it must be refused here. An image is a stream,
 * whose dictionary a conforming file writes in the raw bytes, where the scan reads it, even in a
 * locked file (only strings and stream data are encrypted). The whole file's pictures are held to
 * a budget too, so many pictures each within the limit can't use up the reader. A `stream`
 * keyword that doesn't follow its dictionary is refused: junk ones would hide the objects after
 * them from the scan while PDF.js, reading by offset, still finds them. Nesting is held to
 * MAX_DEPTH dictionaries, so the scan itself can't be made to use up memory.
 *
 * The budget is advisory. What the scan can't see: inline pictures inside a page's content, and a
 * picture inside an object stream (a crafted file can put one there, and PDF.js reads it), which
 * is compressed data the scan never opens. PDF.js refuses any one picture over `maxImageSize`
 * with `stopAtErrors`, and the PDF function's own worker is the backstop for the rest (§7.1). Pure,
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

type Token =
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
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(word)) {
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

interface Dict {
  entries: Map<string, Token[]>;
  key: string | null;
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

/**
 * One token inside a dictionary: a key, or part of its value. A value is one token, or numbers
 * (`2`, or `12 0 R`): a name after numbers starts the next key.
 */
function readEntry(dict: Dict, token: Token): void {
  if (dict.key === null) {
    if (token.kind === 'name') dict.key = token.value;
    return;
  }
  const current = dict.entries.get(dict.key) ?? [];
  if (token.kind === 'name' && current.length > 0) {
    dict.key = token.value;
    return;
  }
  current.push(token);
  dict.entries.set(dict.key, current);
  if (token.kind !== 'number') dict.key = null;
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
      if (top?.key !== null && top !== undefined) top.entries.set(top.key, [{ kind: 'other' }]);
      if (top !== undefined) top.key = null;
      stack.push({ entries: new Map(), key: null });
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
