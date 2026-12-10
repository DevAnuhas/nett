/**
 * A JavaScript or TypeScript source as the import guard reads it (import-graph.ts): every comment
 * blanked to spaces, with lengths and line breaks kept so positions still match the source, and
 * where its strings, template text and pattern literals are. A template's `${…}` is code again. A
 * small lexer, not a parser: a `/` starts a pattern after an operator, an opening bracket or a
 * keyword such as `return`, and is division after a name, a number or a closing bracket; a string
 * left open ends at its line; JSX text is read as code. Pure.
 */

export interface JsSource {
  /** The source with every comment blanked. */
  code: string;
  /** Whether the character at `index` is inside a string, a template's text or a pattern. */
  quoted: (index: number) => boolean;
}

/** After one of these a `/` starts a pattern, not division. */
const BEFORE_PATTERN = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
  '~',
  '^',
]);
/** After one of these words too (`return /x/`). */
const PATTERN_KEYWORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
]);

const WORD_CHAR = /[\w$]/u;

/** The index after a quoted string that opens at `start`, or at its line's end if never closed. */
function stringEnd(source: string, start: number, quote: string): number {
  for (let i = start + 1; i < source.length; i += 1) {
    const c = source[i];
    if (c === '\\') {
      i += 1;
    } else if (c === quote) {
      return i + 1;
    } else if (c === '\n') {
      return i;
    }
  }
  return source.length;
}

/** The index after a pattern literal that opens at `start` (its flags too), or -1 if none closes on its line. */
function patternEnd(source: string, start: number): number {
  let inClass = false;
  for (let i = start + 1; i < source.length; i += 1) {
    const c = source[i];
    if (c === '\n') return -1;
    if (c === '\\') {
      i += 1;
    } else if (c === '[') {
      inClass = true;
    } else if (c === ']') {
      inClass = false;
    } else if (c === '/' && !inClass) {
      let end = i + 1;
      while (end < source.length && /[a-z]/u.test(source[end] ?? '')) end += 1;
      return end;
    }
  }
  return -1;
}

/**
 * From `start`, inside a template's text: the index of the code after it, and whether that code is
 * a `${…}` (true) or what follows the closing backtick (false).
 */
function templateText(source: string, start: number): { end: number; expression: boolean } {
  for (let i = start; i < source.length; i += 1) {
    const c = source[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '`') {
      return { end: i + 1, expression: false };
    } else if (c === '$' && source[i + 1] === '{') {
      return { end: i + 2, expression: true };
    }
  }
  return { end: source.length, expression: false };
}

/** The lexer's state as it reads a source from start to end. */
class Lexer {
  readonly out: string[];
  readonly quotedAt: Uint8Array;
  /** For each template `${` still open, how many `{` inside it are open. */
  private readonly expressions: number[] = [];
  /** The last character of code that isn't white space, and the word it ends, if any. */
  private last = '';
  private word = '';
  /** Whether white space came after `last`. */
  private gap = false;

  private readonly source: string;

  constructor(source: string) {
    this.source = source;
    this.out = source.split('');
    this.quotedAt = new Uint8Array(source.length);
  }

  /** Reads what starts at `i`; answers where to read next. */
  step(i: number): number {
    const c = this.source[i] ?? '';
    const next = this.source[i + 1];
    if (c === '/' && (next === '/' || next === '*')) return this.comment(i, next === '/');
    if (c === "'" || c === '"') return this.quoted(i, stringEnd(this.source, i, c));
    if (c === '`') return this.template(i + 1);
    if (c === '/' && this.patternMayStart()) return this.pattern(i);
    if (c === '}' && this.expressions.at(-1) === 0) {
      // The end of a template's `${…}`: its text goes on.
      this.expressions.pop();
      return this.template(i + 1);
    }
    return this.code(i, c);
  }

  /** Blanks a comment from `i`, keeping its line breaks. */
  private comment(i: number, toLineEnd: boolean): number {
    const close = this.source.indexOf(toLineEnd ? '\n' : '*/', i + 2);
    const end = close === -1 ? this.source.length : close + (toLineEnd ? 0 : 2);
    for (let k = i; k < end; k += 1) {
      if (this.out[k] !== '\n') this.out[k] = ' ';
    }
    return end;
  }

  /** Marks a string, template text or pattern; what follows divides it (`'a' / 2`). */
  private quoted(from: number, to: number): number {
    this.quotedAt.fill(1, from, to);
    this.last = 'a';
    this.word = '';
    return to;
  }

  /** Reads template text from `start` (after its backtick or a `${…}`) up to its end or a `${`. */
  private template(start: number): number {
    const text = templateText(this.source, start);
    this.quoted(start - 1, text.end);
    if (text.expression) {
      this.expressions.push(0);
      this.last = '{';
    }
    return text.end;
  }

  private patternMayStart(): boolean {
    return this.last === '' || BEFORE_PATTERN.has(this.last) || PATTERN_KEYWORDS.has(this.word);
  }

  /** A pattern from `i`, or a division sign when none closes on its line. */
  private pattern(i: number): number {
    const end = patternEnd(this.source, i);
    return end === -1 ? this.code(i, '/') : this.quoted(i, end);
  }

  /** One character of code. */
  private code(i: number, c: string): number {
    if (/\s/u.test(c)) {
      this.gap = true;
      return i + 1;
    }
    const open = this.expressions.length - 1;
    if (open >= 0 && (c === '{' || c === '}')) {
      this.expressions[open] = (this.expressions[open] ?? 0) + (c === '{' ? 1 : -1);
    }
    if (WORD_CHAR.test(c)) {
      this.word = this.gap || !WORD_CHAR.test(this.last) ? c : this.word + c;
    } else {
      this.word = '';
    }
    this.last = c;
    this.gap = false;
    return i + 1;
  }
}

export function readJsSource(source: string): JsSource {
  const lexer = new Lexer(source);
  for (let i = 0; i < source.length; i = lexer.step(i));
  return { code: lexer.out.join(''), quoted: (index) => lexer.quotedAt[index] === 1 };
}
