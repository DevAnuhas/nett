/**
 * The import guard's lexer (scripts/lib/js-source.ts): comments blanked with every position and
 * line break kept, and strings, template text and patterns marked, so the guard reads code only.
 * Each misread it knows of is either fixed or fails closed (an `import(` after it is still seen, or
 * the source is reported unreadable); the ones that remain are pinned here as its stated limits.
 */
// oxlint-disable no-template-curly-in-string -- these strings are JavaScript sources under test: their ${ is meant as written
import { describe, expect, it } from 'vitest';
import { readJsSource } from '../../../../scripts/lib/js-source.ts';

/** The source with each quoted character as `q` and every other one as `.`. */
function quotedMask(source: string): string {
  const { quoted } = readJsSource(source);
  return Array.from({ length: source.length }, (_, i) => (quoted(i) ? 'q' : '.')).join('');
}

describe('readJsSource', () => {
  it('blanks comments, keeping every position and line break', () => {
    const source = 'a // one\nb /* two\nthree */ c';
    const { code } = readJsSource(source);
    expect([code.length, code.split('\n').length, code]).toStrictEqual([
      source.length,
      3,
      'a       \nb       \n         c',
    ]);
  });

  it.each([
    ['division twice', 'a / b / c', '.........'],
    ['a pattern after =', 'x = /re/', '....qqqq'],
    ['division after a call', 'f(a)/re/g', '.........'],
    ['a pattern after if (…)', 'if (ok) /re/.test(s)', '........qqqq........'],
    ['a pattern after return', 'return /re/', '.......qqqq'],
    ['a pattern after yield', 'yield /re/', '......qqqq'],
    ['a pattern after in', 'x in /re/', '.....qqqq'],
    ['a pattern after a spread await', 'f(...await /re/)', '...........qqqq.'],
    ['a pattern holding //', String.raw`x = /\/\//; y`, '....qqqqqq...'],
    ['an escaped quote', String.raw`'it\'s' + "a\"b"`, 'qqqqqqq...qqqqqq'],
    ['nested templates', '`a${`b${c}d`}e`', 'qqqqqqqq.qqqqqq'],
    // A template's own ${ and } are part of it; the code between them is not.
    ['a } in a string inside ${}', "`x${'}'}y`", 'qqqqqqqqqq'],
    // A member named for or with (Symbol.for, Array#with) is a call, not a condition: a / after it divides.
    ['division after a member call named for', "Symbol.for('k') / 2 / 3", '...........qqq.........'],
    ['division after a member call named with', 'arr.with(0, n) / 2 / 4', '......................'],
    ['division after a private method named for', 'this.#for(x) / 2 / 3', '....................'],
    ['division after an optional call named for', 'a?.for(x) / 2 / 3', '.................'],
    ['division after a member past a number’s own dot', '1..in / 2 / 3', '.............'],
    // A member named like a keyword that a pattern may follow (in, yield, return …) is a value: a / after it divides.
    ['division after a member named in', 'a.in / b / 2', '............'],
    ['division after a member named yield', 'bond.yield / b / 12', '...................'],
    ['division after a member named return', 'p.return / b / 2', '................'],
  ])('marks %s', (_, source, mask) => {
    expect(quotedMask(source)).toBe(mask);
  });

  it('keeps // inside a pattern as code, not a comment', () => {
    expect(readJsSource(String.raw`x = /\/\//; y`).code).toBe(String.raw`x = /\/\//; y`);
  });

  it('reads a quote left open at its line’s end as a character, so the code after it is seen', () => {
    // JSX text such as "Don't" is not a string: what follows on its line stays code.
    const source = "<p>Don't</p>; f(x)";
    expect([quotedMask(source), readJsSource(source).unreadable]).toStrictEqual(['..................', null]);
  });

  it.each([
    ['a template', 'const a = 1;\nconst t = `open', 'a template opened on line 2 is never closed'],
    ['a ${ in a template', 'const t = `a${ f(x)', 'a ${ in a template opened on line 1 is never closed'],
    ['a comment', 'f(x);\n/* open', 'a comment opened on line 2 is never closed'],
    ['a template after its ${…}', 'const t = `a\n${`b`}\nc', 'a template opened on line 1 is never closed'],
  ])('calls a source unreadable when %s is left open at its end', (_, source, reason) => {
    expect(readJsSource(source).unreadable).toBe(reason);
  });

  it('reads a whole, ordinary source as readable', () => {
    expect(readJsSource("const a = `x${'y'}`; // done\n").unreadable).toBeNull();
  });

  // Its stated limits: a small lexer, not a parser.
  it('pairs quotes in JSX text up on a line as strings (a stated limit)', () => {
    // "It's" and the quote in f('x' pair up, so the text between them reads as a string.
    expect(quotedMask("<p>It's</p>; f('x')")).toBe('.....qqqqqqqqqqq...');
  });

  it('reads a / after an object literal’s } as a pattern, as after a block (a stated limit)', () => {
    // Which a closing brace ends needs a parser; reading a pattern there can hide code until it closes.
    expect(quotedMask('x = {a} / 2 / 3')).toBe('........qqqqq..');
  });

  it('reads two backticks in JSX text as a template between them (a stated limit)', () => {
    // One backtick alone leaves a template open to the end: unreadable, which the guard reports.
    expect([
      quotedMask('<p>a ` b</p>; f(x); <p>c ` d</p>'),
      readJsSource('<p>Press `</p>; f(x)').unreadable,
    ]).toStrictEqual(['.....qqqqqqqqqqqqqqqqqqqqq......', 'a template opened on line 1 is never closed']);
  });
});
