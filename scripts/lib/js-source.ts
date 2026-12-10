/**
 * A JavaScript or TypeScript source as the import guard reads it (import-graph.ts) and the
 * functions guard reads a script (functions.ts): every comment blanked to spaces, with lengths and
 * line breaks kept so positions still match the source, and where its strings, template text and
 * pattern literals are. A template's `${…}` is code again. Pure.
 *
 * A small lexer, not a parser. A `/` starts a pattern after an operator, an opening bracket, a
 * keyword such as `return` (not a member so named: `bond.yield /` divides), or the `)` of `if (…)`,
 * `while (…)`, `for (…)` or `with (…)` (not a member call such as `Symbol.for(…)`); after a name, a
 * number or another closing bracket it is division. Where it can misread, it fails closed:
 * - a quote left open at its line's end is a character, not a string (JSX text such as "Don't"),
 *   so the code after it on that line is read;
 * - a template, a template's `${` or a comment left open at the end makes the source unreadable
 *   (`unreadable`), which the guard reports instead of trusting what it read.
 *
 * Its stated limits (tests pin them): JSX text is read as code, so two quotes in it that pair up on
 * a line ("It's" … `f('x')`) read as a string between them, and two backticks in it as a template
 * between them; and a `/` after a closing `}` starts a pattern, as after a block, so after an object
 * literal (`{a} / 2 / 3`) a division reads as one. Code inside such a span is not seen as code.
 */

export interface JsSource {
  /** The source with every comment blanked. */
  code: string;
  /** Whether the character at `index` is inside a string, a template's text or a pattern. */
  quoted: (index: number) => boolean;
  /** Why the source can't be read to its end (something left open), or null. */
  unreadable: string | null;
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
/** A `(` after one of these words: its `)` ends a condition, so a `/` after it starts a pattern. */
const CONTROL_WORDS = new Set(['if', 'while', 'for', 'with']);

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

/** The index after a quoted string that opens at `start`, or -1 if it isn't closed on its line. */
function stringEnd(source: string, start: number, quote: string): number {
  for (let i = start + 1; i < source.length; i += 1) {
    const c = source[i];
    if (c === '\\') {
      i += 1;
    } else if (c === quote) {
      return i + 1;
    } else if (c === '\n') {
      return -1;
    }
  }
  return -1;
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
 * From `start`, inside a template's text: the index of the code after it, and what comes next: a
 * `${…}`, what follows the closing backtick, or nothing (the template is never closed).
 */
function templateText(source: string, start: number): { end: number; next: 'expression' | 'code' | 'open' } {
  for (let i = start; i < source.length; i += 1) {
    const c = source[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '`') {
      return { end: i + 1, next: 'code' };
    } else if (c === '$' && source[i + 1] === '{') {
      return { end: i + 2, next: 'expression' };
    }
  }
  return { end: source.length, next: 'open' };
}

/** The line, counted from 1, of position `index`. */
function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

/** The lexer's state as it reads a source from start to end. */
class Lexer {
  readonly out: string[];
  readonly quotedAt: Uint8Array;
  /** Why the source can't be read to its end, once something is left open. */
  unreadable: string | null = null;
  /**
   * For each template `${` still open: where it and its template opened, and how many `{` inside it
   * are open.
   */
  private readonly expressions: { at: number; template: number; braces: number }[] = [];
  /** For each `(` still open: whether it opened a condition (`if (`, `while (` …). */
  private readonly parens: boolean[] = [];
  /** Whether `last` is the `)` of a condition. */
  private conditionClosed = false;
  /** The last character of code that isn't white space, and the word it ends, if any. */
  private last = '';
  private word = '';
  /**
   * Whether `word` is a member's name (after `.`, `?.` or `#`): `Symbol.for(` is a call, not a
   * condition, and `bond.yield /` divides.
   */
  private member = false;
  /** How many `.` in a row end at `last`: three are a spread (`...await /re/`), fewer a member access. */
  private dots = 0;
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
    if (c === "'" || c === '"') {
      // A quote left open at its line's end is no string: read on as code (fails closed).
      const end = stringEnd(this.source, i, c);
      return end === -1 ? this.code(i, c) : this.quoted(i, end);
    }
    if (c === '`') return this.template(i + 1);
    if (c === '/' && this.patternMayStart()) return this.pattern(i);
    const expression = this.expressions.at(-1);
    if (c === '}' && expression?.braces === 0) {
      // The end of a template's `${…}`: its text goes on.
      this.expressions.pop();
      return this.template(i + 1, expression.template);
    }
    return this.code(i, c);
  }

  /** Blanks a comment from `i`, keeping its line breaks. */
  private comment(i: number, toLineEnd: boolean): number {
    const close = this.source.indexOf(toLineEnd ? '\n' : '*/', i + 2);
    if (close === -1 && !toLineEnd) this.leftOpen('a comment', i);
    const end = close === -1 ? this.source.length : close + (toLineEnd ? 0 : 2);
    for (let k = i; k < end; k += 1) {
      if (this.out[k] !== '\n') this.out[k] = ' ';
    }
    return end;
  }

  /** Notes the first thing left open at the end: the source is unreadable from there. */
  leftOpen(what: string, at: number): void {
    this.unreadable ??= `${what} opened on line ${lineOf(this.source, at)} is never closed`;
  }

  /** At the end: a template's `${` still open leaves the source unreadable. */
  finish(): void {
    const open = this.expressions.at(0);
    if (open !== undefined) this.leftOpen('a ${ in a template', open.at);
  }

  /** Marks a string, template text or pattern; what follows divides it (`'a' / 2`). */
  private quoted(from: number, to: number): number {
    this.quotedAt.fill(1, from, to);
    this.last = 'a';
    this.word = '';
    this.conditionClosed = false;
    return to;
  }

  /**
   * Reads template text from `start` (after its opening backtick at `opened`, or after a `${…}`) up
   * to its end or its next `${`.
   */
  private template(start: number, opened = start - 1): number {
    const text = templateText(this.source, start);
    this.quoted(start - 1, text.end);
    if (text.next === 'open') this.leftOpen('a template', opened);
    if (text.next === 'expression') {
      this.expressions.push({ at: text.end - 2, template: opened, braces: 0 });
      this.last = '{';
    }
    return text.end;
  }

  private patternMayStart(): boolean {
    return (
      this.last === '' ||
      BEFORE_PATTERN.has(this.last) ||
      (PATTERN_KEYWORDS.has(this.word) && !this.member) ||
      (this.last === ')' && this.conditionClosed)
    );
  }

  /** A pattern from `i`, or a division sign when none closes on its line. */
  private pattern(i: number): number {
    const end = patternEnd(this.source, i);
    return end === -1 ? this.code(i, '/') : this.quoted(i, end);
  }

  /** How many `.` in a row end at `c`, counting on from the run that ends at `last`. */
  private dotsAfter(c: string): number {
    if (c !== '.') return 0;
    return this.last === '.' ? this.dots + 1 : 1;
  }

  /** One character of code. */
  private code(i: number, c: string): number {
    if (/\s/u.test(c)) {
      this.gap = true;
      return i + 1;
    }
    const open = this.expressions.at(-1);
    if (open !== undefined && (c === '{' || c === '}')) open.braces += c === '{' ? 1 : -1;
    // A `(` right after if, while, for or with opens a condition; its `)` closes it. A member of that
    // name (`Symbol.for(`, `arr.with(`) is a call instead.
    if (c === '(') this.parens.push(CONTROL_WORDS.has(this.word) && !this.member);
    this.conditionClosed = c === ')' && this.parens.pop() === true;
    if (WORD_CHAR.test(c)) {
      const starts = this.gap || !WORD_CHAR.test(this.last);
      if (starts) this.member = (this.last === '.' && this.dots !== 3) || this.last === '#';
      this.word = starts ? c : this.word + c;
    } else {
      this.word = '';
    }
    this.dots = this.dotsAfter(c);
    this.last = c;
    this.gap = false;
    return i + 1;
  }
}

export function readJsSource(source: string): JsSource {
  const lexer = new Lexer(source);
  for (let i = 0; i < source.length; i = lexer.step(i));
  lexer.finish();
  return {
    code: lexer.out.join(''),
    quoted: (index) => lexer.quotedAt[index] === 1,
    unreadable: lexer.unreadable,
  };
}
