/**
 * Test hygiene under vitest's `isolate: false`: a test that opens a sheet, picker or confirmation
 * must let Radix give focus back after it unmounts, before the next test starts, or that late focus
 * move lands in the next test. This finds each describe block (at any depth), and the file's own
 * top-level tests, that may open one but whose afterEach hooks never settle focus. Pure.
 *
 * May open one: its tests or hooks, a before hook of a block around it, or a helper of the file's
 * that they use, stub the screen size (`stubViewport`), render a component named like an overlay
 * (`…Sheet`, `…Picker`, `…Confirm…`, `…Menu`, `…Popover`, `…Dialog`, `…Drawer`, `…Select`,
 * `…Command`), look one up by role (`dialog`, `alertdialog`, `listbox`, `menu`, `menuitem`,
 * `option`), or select one by `[role=…]`. Code is read with every string's contents blanked, so test
 * sources kept in strings (a guard's own fixtures) are data, not tests; a role lookup or a selector
 * then reads its own argument.
 *
 * Settles focus: an afterEach of the block, of a block around it, or of the file, is
 * `afterSheetTest` or calls it, or calls `focusReturned` or `sheetsClosed` after its own last
 * `cleanup()`. Settling before the unmount, or in a separate hook, does not count: Vitest runs
 * after hooks last registered first. Those names count only as imported from lib/testing/sheet; a
 * function of the file's own (an arrow function too) counts by what its body does.
 */
import { lineAt, stripComments } from './native-controls';

export interface UnsettledBlock {
  /** 1-based line of the describe, or of the file's first top-level test. */
  line: number;
  /** The describe's title, or "(file)" for the file's own top-level tests. */
  title: string;
  /** The first sign that it opens something. */
  opens: string;
}

const ROLES = 'dialog|alertdialog|listbox|menu|menuitem|option';
const OVERLAY_TAG = /<\w*(?:Sheet|Picker|Confirm\w*|Menu|Popover|Dialog|Drawer|Select|Command)\b/gu;
const STUB_CALL = /\bstubViewport\s*\(/gu;
const ROLE_ARGUMENT = new RegExp(`^\\s*(?<quote>['"\`])(?:${ROLES})\\k<quote>`, 'u');
const ROLE_SELECTOR = new RegExp(`\\[role=(?<quote>['"]?)(?:${ROLES})\\k<quote>\\]`, 'u');
const BY_ROLE_CALL = /\w*ByRole\s*\(/gu;
const SELECTOR_CALL = /\b(?:querySelector|querySelectorAll|closest)\s*(?:<[^>()]*>)?\s*\(/gu;
const SHEET_MODULE = /^(?:@\/lib\/testing\/sheet|(?:\.{1,2}\/)+(?:[\w-]+\/)*sheet)$/u;
const IMPORT_LIST = /\bimport\s*\{(?<list>[^}]*)\}\s*from\s*(?<quote>['"])(?<from>[^'"]+)\k<quote>/gu;
const DESCRIBE_CALL = /\bdescribe(?<chain>(?:\.\w+)*)\s*\(/gu;
const TEST_CALL = /\b(?:it|test)(?<chain>(?:\.\w+)*)\s*\(/gu;
const HOOK_CALL = /\b(?<hook>afterEach|beforeEach|beforeAll)\s*\(/gu;
const FUNCTION_DECLARATION = /\bfunction\s+(?<name>\w+)\s*(?:<[^>()]*>)?\s*\(/gu;
const CONSTANT_DECLARATION = /\b(?:const|let)\s+(?<name>\w+)\s*(?::[^=;]+)?=(?![=>])/gu;
const TITLE = /(?<quote>['"`])(?<title>(?:(?!\k<quote>)[^\\]|\\.)*)\k<quote>/u;

interface Source {
  /** The file with comments blanked. */
  code: string;
  /** The same, with every string's contents blanked too: offsets match `code`. */
  blank: string;
}

interface Range {
  start: number;
  end: number;
}

/** `code` with each string's contents blanked to spaces (quotes and newlines kept). */
function blankStrings(code: string): string {
  const out: string[] = [];
  for (let i = 0; i < code.length; i += 1) {
    const quote = code[i] ?? '';
    out.push(quote);
    if (quote === '"' || quote === "'" || quote === '`') {
      i += 1;
      while (i < code.length && code[i] !== quote) {
        const step = code[i] === '\\' ? 2 : 1;
        out.push(code.slice(i, i + step).replaceAll(/[^\n]/gu, ' '));
        i += step;
      }
      if (i < code.length) out.push(quote);
    }
  }
  return out.join('');
}

/** The end (exclusive) of the bracket pair that opens at `start`, read in blanked code. */
function closing(blank: string, start: number): number {
  const open = blank[start];
  const close = { '(': ')', '{': '}', '[': ']' }[open ?? ''] ?? ')';
  let depth = 0;
  for (let i = start; i < blank.length; i += 1) {
    if (blank[i] === open) depth += 1;
    else if (blank[i] === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return blank.length;
}

/** A call whose first `(` is at `open`: where its last argument list opens, and where it ends. */
function call(blank: string, open: number, chain: string): { lastOpen: number; end: number } {
  const first = closing(blank, open);
  const next = chain.includes('.each') ? /^\s*\(/u.exec(blank.slice(first)) : null;
  if (next === null) return { lastOpen: open, end: first };
  const lastOpen = first + next[0].length - 1;
  return { lastOpen, end: closing(blank, lastOpen) };
}

/** Each match of `pattern` in `ranges` of the blanked code, with its offset in the file. */
function matchesIn(
  src: Source,
  ranges: readonly Range[],
  pattern: RegExp,
): { at: number; match: RegExpExecArray }[] {
  return ranges.flatMap((range) =>
    [...src.blank.slice(range.start, range.end).matchAll(pattern)].map((match) => ({
      at: range.start + match.index,
      match,
    })),
  );
}

/** The first sign, in `ranges`, that the code opens something; undefined when there is none. */
function opensIn(src: Source, ranges: readonly Range[], openers: ReadonlySet<string>): string | undefined {
  const signs: { at: number; text: string }[] = [
    ...matchesIn(src, ranges, OVERLAY_TAG).map(({ at, match }) => ({ at, text: match[0] })),
    ...matchesIn(src, ranges, STUB_CALL).map(({ at }) => ({ at, text: 'stubViewport(' })),
    ...matchesIn(src, ranges, BY_ROLE_CALL).flatMap(({ at, match }) => {
      const role = ROLE_ARGUMENT.exec(src.code.slice(at + match[0].length));
      return role === null ? [] : [{ at, text: `ByRole(${role[0].trim()}` }];
    }),
    ...matchesIn(src, ranges, SELECTOR_CALL).flatMap(({ at, match }) => {
      const open = at + match[0].length - 1;
      const selector = ROLE_SELECTOR.exec(src.code.slice(open, closing(src.blank, open)));
      return selector === null ? [] : [{ at, text: selector[0] }];
    }),
    ...[...openers].flatMap((name) =>
      matchesIn(src, ranges, new RegExp(`\\b${name}\\b`, 'gu')).map(({ at }) => ({
        at,
        text: `${name} (a helper that opens)`,
      })),
    ),
  ];
  return signs.toSorted((a, b) => a.at - b.at)[0]?.text;
}

interface Declared {
  name: string;
  range: Range;
}

/** The file's own functions and constants (arrow functions among them), at any depth. */
function declarations(src: Source): Declared[] {
  const { blank } = src;
  const functions = [...blank.matchAll(FUNCTION_DECLARATION)].map((match) => {
    const params = closing(blank, match.index + match[0].length - 1);
    const body = blank.indexOf('{', params);
    return {
      name: match.groups?.name ?? '',
      range: { start: params, end: body === -1 ? params : closing(blank, body) },
    };
  });
  const constants = [...blank.matchAll(CONSTANT_DECLARATION)].map((match) => {
    const start = match.index + match[0].length;
    let depth = 0;
    let end = start;
    for (; end < blank.length; end += 1) {
      const ch = blank[end];
      if (ch === '(' || ch === '{' || ch === '[') depth += 1;
      else if (ch === ')' || ch === '}' || ch === ']') depth -= 1;
      if (depth < 0 || (depth === 0 && ch === ';')) break;
    }
    return { name: match.groups?.name ?? '', range: { start, end } };
  });
  return [...functions, ...constants];
}

/** Local names of what the file imports from lib/testing/sheet, by the name it exports. */
function sheetImports(code: string): Map<string, string[]> {
  const byExport = new Map<string, string[]>();
  for (const match of code.matchAll(IMPORT_LIST)) {
    if (!SHEET_MODULE.test(match.groups?.from ?? '')) continue;
    for (const part of (match.groups?.list ?? '').split(',')) {
      const [exported = '', local = exported] = part.trim().split(/\s+as\s+/u);
      if (exported !== '') byExport.set(exported, [...(byExport.get(exported) ?? []), local]);
    }
  }
  return byExport;
}

interface Settlers {
  /** Names that end a sheet test in full (unmount, then let focus come back). */
  teardown: Set<string>;
  /** Names whose call lets focus come back. */
  settle: Set<string>;
}

/** Where the last call of any of `names` in `text` starts; -1 when there is none. */
function lastCall(text: string, names: Iterable<string>): number {
  let last = -1;
  for (const name of names) {
    for (const match of text.matchAll(new RegExp(`\\b${name}\\s*\\(`, 'gu'))) {
      last = Math.max(last, match.index);
    }
  }
  return last;
}

/** Whether `hook`, an afterEach's argument list or a function's body, ends a sheet test in full. */
function endsInFull(hook: string, known: Settlers): boolean {
  const reference = /^\(\s*(?<name>\w+)\s*\)$/u.exec(hook.trim())?.groups?.name;
  if (reference !== undefined) return known.teardown.has(reference);
  if (lastCall(hook, known.teardown) !== -1) return true;
  const cleanup = lastCall(hook, ['cleanup']);
  return cleanup !== -1 && lastCall(hook, known.settle) > cleanup;
}

/** What the file's own names do, to a fixed point: which end a test in full, and which settle. */
function settlers(src: Source, declared: readonly Declared[]): Settlers {
  const imports = sheetImports(src.code);
  const known: Settlers = {
    teardown: new Set(imports.get('afterSheetTest')),
    settle: new Set([
      ...(imports.get('afterSheetTest') ?? []),
      ...(imports.get('focusReturned') ?? []),
      ...(imports.get('sheetsClosed') ?? []),
    ]),
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const { name, range } of declared) {
      const text = src.blank.slice(range.start, range.end);
      if (!known.teardown.has(name) && endsInFull(text, known)) {
        known.teardown.add(name);
        changed = true;
      }
      if (!known.settle.has(name) && lastCall(text, known.settle) !== -1) {
        known.settle.add(name);
        changed = true;
      }
    }
  }
  return known;
}

/** The names of the file's own helpers that open something, to a fixed point. */
function openingHelpers(src: Source, declared: readonly Declared[]): Set<string> {
  const openers = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const { name, range } of declared) {
      if (!openers.has(name) && opensIn(src, [range], openers) !== undefined) {
        openers.add(name);
        changed = true;
      }
    }
  }
  return openers;
}

interface Block {
  title: string;
  line: number;
  /** Its own code: its body without the describes inside it. */
  own: Range[];
  /** Its tests (it / test calls). */
  tests: Range[];
  /** Its afterEach argument lists, and its before hooks. */
  after: Range[];
  before: Range[];
  children: Block[];
}

/** `range` without the `holes` inside it. */
function without(range: Range, holes: readonly Range[]): Range[] {
  const pieces: Range[] = [];
  let { start } = range;
  for (const hole of holes.toSorted((a, b) => a.start - b.start)) {
    if (hole.start > start) pieces.push({ start, end: hole.start });
    start = Math.max(start, hole.end);
  }
  if (start < range.end) pieces.push({ start, end: range.end });
  return pieces;
}

/** The block whose body is `range`: its own code, its hooks and tests, and the describes inside it. */
function parseBlock(src: Source, range: Range, title: string, line: number): Block {
  const children: Block[] = [];
  const holes: Range[] = [];
  for (const { at, match } of matchesIn(src, [range], DESCRIBE_CALL)) {
    if (holes.some((hole) => at >= hole.start && at < hole.end)) continue;
    const { lastOpen, end } = call(src.blank, at + match[0].length - 1, match.groups?.chain ?? '');
    holes.push({ start: at, end });
    const arrow = src.blank.slice(lastOpen, end).search(/\bfunction\b|=>/u);
    const body = arrow === -1 ? -1 : src.blank.indexOf('{', lastOpen + arrow);
    const childTitle = TITLE.exec(src.code.slice(lastOpen, end))?.groups?.title ?? '';
    const bodyRange =
      body === -1 || body >= end
        ? { start: end, end }
        : { start: body + 1, end: closing(src.blank, body) - 1 };
    children.push(parseBlock(src, bodyRange, childTitle, lineAt(src.code, at)));
  }
  const own = without(range, holes);
  const tests = matchesIn(src, own, TEST_CALL).map(({ at, match }) => ({
    start: at,
    end: call(src.blank, at + match[0].length - 1, match.groups?.chain ?? '').end,
  }));
  const hooks = matchesIn(src, own, HOOK_CALL).map(({ at, match }) => {
    const open = at + match[0].length - 1;
    return { hook: match.groups?.hook, range: { start: open, end: closing(src.blank, open) } };
  });
  return {
    title,
    line,
    own,
    tests,
    after: hooks.filter((hook) => hook.hook === 'afterEach').map((hook) => hook.range),
    before: hooks.filter((hook) => hook.hook !== 'afterEach').map((hook) => hook.range),
    children,
  };
}

/** Every describe block, and the file's own top-level tests, that may open a sheet and never settles focus. */
export function findUnsettledSheetTests(source: string): UnsettledBlock[] {
  const code = stripComments(source);
  const src: Source = { code, blank: blankStrings(code) };
  const declared = declarations(src);
  const known = settlers(src, declared);
  const openers = openingHelpers(src, declared);
  const file = parseBlock(src, { start: 0, end: code.length }, '(file)', 1);
  const found: UnsettledBlock[] = [];
  const visit = (
    block: Block,
    settledAbove: boolean,
    openedAbove: string | undefined,
    isFile: boolean,
  ): void => {
    const settled =
      settledAbove || block.after.some((hook) => endsInFull(src.blank.slice(hook.start, hook.end), known));
    const inherited = openedAbove ?? opensIn(src, block.before, openers);
    // The file's own code is mostly helpers and imports: only its top-level tests and hooks count there.
    const opens = opensIn(src, isFile ? [...block.tests, ...block.before] : block.own, openers) ?? inherited;
    const [first] = block.tests;
    if (first !== undefined && opens !== undefined && !settled) {
      found.push({ line: isFile ? lineAt(code, first.start) : block.line, title: block.title, opens });
    }
    for (const child of block.children) visit(child, settled, inherited, false);
  };
  visit(file, false, undefined, true);
  return found.toSorted((a, b) => a.line - b.line);
}
