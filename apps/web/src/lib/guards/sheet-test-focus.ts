/**
 * Test hygiene under vitest's `isolate: false`: a test that opens a sheet, picker or confirmation
 * must let Radix give focus back after it unmounts, before the next test starts, or that late focus
 * move lands in the next test. This finds each describe block (at any depth), and the file's own
 * top-level tests, that may open one but whose afterEach hooks never settle focus.
 *
 * It reads each file's syntax tree from TypeScript's own parser (7.x runs it in its native compiler:
 * one process for the whole batch), so strings, regular expressions, comments and JSX text are
 * never mistaken for code. A file that does not parse is a finding of its own, "(unreadable)". It
 * imports `typescript/unstable/*`, so `typescript` stays pinned to an exact version (DECISIONS).
 *
 * Blocks and tests: bare `describe`, `it` and `test` calls, with their chains (`.each`, `.for`,
 * `.skipIf`, `.runIf`, a tagged-template `.each`), and the file's own names for them (`const
 * sheetTest = test.extend(…)`); a method that shares the name is not one. A body may be passed by
 * reference: `describe('t', suite)` reads the file's function `suite` as the describe's body, and
 * `it('t', openSheet)` reads `openSheet` as the test's.
 *
 * Hooks: a hook belongs to a block when it is a statement of the block's own body (the file's, for
 * the file), or of a function of the file's that such a statement calls (`useSheetTeardown();`).
 * A hook anywhere else (in a loop, a condition, a callback, a function used some other way) belongs
 * to no block.
 *
 * May open one: its tests or hooks, a before hook of a block around it, or a function, class or
 * value of the file's that they use, call `stubViewport` (as a member, by an alias, through a
 * namespace import), render an element with an overlay's name in any segment (`…Sheet`, `…Picker`,
 * `…Confirm…`, `…Menu`, `…Popover`, `…Dialog`, `…Drawer`, `…Select`, `…Command`; `<Dialog.Root>`),
 * look one up by role (`dialog`, `alertdialog`, `listbox`, `menu`, `menuitem`, `option`; in
 * parentheses, cast, or with type arguments), or select one by `[role=…]` anywhere in the selector
 * argument's text (a string, a template, a `+` join, a `.concat`). A role or a selector held in a
 * constant of the file's counts too. In a describe all of its own code counts, a `.each` table
 * included; in the file, only its tests and before hooks do.
 *
 * Settles focus: an afterEach of the block, of a block around it, or of the file, is
 * `afterSheetTest` or calls it, or calls `focusReturned` or `sheetsClosed` after its own last bare
 * `cleanup()`. Settling before the unmount, or in a separate hook, does not count: Vitest runs
 * after hooks last registered first. Those names count only as imported from lib/testing/sheet (by
 * name, by alias or through a namespace import); a function of the file's own (an arrow function
 * too) counts by what its body does.
 *
 * Known limits. These flag a block that may in fact settle:
 * - Names are matched by name, not by scope. A function name declared twice in a file stands for
 *   both: either may open, the hooks in neither count, and it settles only if both do.
 * - A hook outside a block's own statements (in a loop, `forEach(suite)`, a condition) counts for
 *   no block.
 * - Settling in a `test.extend` fixture's own teardown does not count.
 *
 * These miss a block that opens one:
 * - A helper imported from another file is not read (lib/testing/sheet's names aside).
 * - A constant is followed one step, and not from inside a template or a join (`` `${DIALOG} li` ``).
 * - A selector with another attribute operator (`[role~=dialog]`), and a role or tag built at run
 *   time, are not seen.
 */
import type { Node, SourceFile } from 'typescript/unstable/ast';
import {
  isArrowFunction,
  isAsExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isNamedImports,
  isNamespaceImport,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSourceFile,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTypeAssertion,
  isVariableDeclaration,
} from 'typescript/unstable/ast/is';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { API } from 'typescript/unstable/sync';
import { lineAt } from './native-controls';

export interface UnsettledBlock {
  /** 1-based line of the describe, of the file's first top-level test, or of the parse error. */
  line: number;
  /** The describe's title, "(file)" for the file's own top-level tests, or "(unreadable)". */
  title: string;
  /** The first sign that it opens something (or, unreadable, the parser's message). */
  opens: string;
}

const ROLES: ReadonlySet<string> = new Set([
  'dialog',
  'alertdialog',
  'listbox',
  'menu',
  'menuitem',
  'option',
]);
const ROLE_QUERY = /^(?:get|getAll|query|queryAll|find|findAll)ByRole$/u;
const SELECTOR_CALLS: ReadonlySet<string> = new Set([
  'querySelector',
  'querySelectorAll',
  'closest',
  'matches',
]);
/** `[role=dialog]`, quoted or not, spaced or not, its quotes escaped or not (it is read as source text). */
const ROLE_SELECTOR =
  /\[\s*role\s*=\s*\\?(?<quote>['"]?)(?:dialog|alertdialog|listbox|menu|menuitem|option)\\?\k<quote>\s*\]/u;
const OVERLAY_NAME = /^\w*(?:Sheet|Picker|Confirm\w*|Menu|Popover|Dialog|Drawer|Select|Command)$/u;
const TEST_API: ReadonlySet<string> = new Set(['describe', 'it', 'test']);
const AFTER = 'afterEach';
const BEFORE: ReadonlySet<string> = new Set(['beforeEach', 'beforeAll']);
const HOOKS: ReadonlySet<string> = new Set([AFTER, 'afterAll', ...BEFORE]);
/** lib/testing/sheet, as a path in the web app (`@/` is apps/web/src). */
const SHEET_MODULE = '/apps/web/src/lib/testing/sheet';
/** Its names this reads, for a namespace import of it (`sheet.afterSheetTest`). */
const SHEET_EXPORTS = ['afterSheetTest', 'focusReturned', 'sheetsClosed', 'stubViewport'];

/** Where the parser's virtual project lives, and its config. */
const VIRTUAL_ROOT = '/guard';
const TSCONFIG = `${VIRTUAL_ROOT}/tsconfig.json`;

/** A test file's path (as the web test project sees it) in the virtual project. */
function virtualPath(path: string): string {
  return `${VIRTUAL_ROOT}/${path.replace(/^\/+/u, '')}`;
}

/** A file's text and tree. */
interface Parsed {
  path: string;
  text: string;
  tree: SourceFile;
}

/** The text of `node` in its file. */
function textOf(file: Parsed, node: Node): string {
  return file.text.slice(node.getStart(file.tree), node.end);
}

/** A string literal's value, or undefined for anything else. */
function stringValue(node: Node | undefined): string | undefined {
  if (node !== undefined && (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return undefined;
}

/** `node` without the parentheses, casts and non-null marks around it: `(('x' as const))!` → 'x'. */
function unwrap(node: Node): Node {
  if (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    isNonNullExpression(node) ||
    isTypeAssertion(node)
  ) {
    return unwrap(node.expression);
  }
  return node;
}

/** The nodes directly under `node`, in source order. */
function childrenOf(node: Node): Node[] {
  const list: Node[] = [];
  node.forEachChild((child) => {
    list.push(child);
  });
  return list;
}

/** The name a call is made by: `f(…)` → f, `a.b.f(…)` and `a['f'](…)` → f. */
function calleeName(callee: Node): string | undefined {
  if (isIdentifier(callee)) return callee.text;
  if (isPropertyAccessExpression(callee)) return callee.name.text;
  if (isElementAccessExpression(callee)) return stringValue(callee.argumentExpression);
  return undefined;
}

/** The name a reference is written with: `f` → f; `ns.f` and `ns['f']` → ns.f; else undefined. */
function referenceName(node: Node): string | undefined {
  if (isIdentifier(node)) return node.text;
  if (isPropertyAccessExpression(node) && isIdentifier(node.expression)) {
    return `${node.expression.text}.${node.name.text}`;
  }
  if (isElementAccessExpression(node) && isIdentifier(node.expression)) {
    const member = stringValue(node.argumentExpression);
    return member === undefined ? undefined : `${node.expression.text}.${member}`;
  }
  return undefined;
}

/** The bare identifier a call chain starts from: `describe.each(x)(…)` → describe; `re.test(…)` → re. */
function chainRoot(callee: Node): string | undefined {
  if (isIdentifier(callee)) return callee.text;
  if (isPropertyAccessExpression(callee)) return chainRoot(callee.expression);
  if (isCallExpression(callee)) return chainRoot(callee.expression);
  if (isTaggedTemplateExpression(callee)) return chainRoot(callee.tag);
  return undefined;
}

/** `/a/b/c.test.ts` + `../d` → `/a/d`: a module specifier resolved against the file it is in. */
function resolveSpecifier(from: string, specifier: string): string {
  const bare = specifier.replace(/\.tsx?$/u, '');
  if (bare.startsWith('@/')) return `/apps/web/src/${bare.slice(2)}`;
  if (!bare.startsWith('.')) return bare;
  const parts = from.split('/').slice(0, -1);
  for (const part of bare.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/**
 * What the file imports from lib/testing/sheet, as each name is written → the name it exports:
 * `{ stubViewport as wide }` gives wide → stubViewport; `* as sheet` gives sheet.stubViewport →
 * stubViewport (and so on for each name this reads).
 */
function sheetImports(file: Parsed): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of childrenOf(file.tree)) {
    if (!isImportDeclaration(statement)) continue;
    const from = stringValue(statement.moduleSpecifier);
    const bindings = statement.importClause?.namedBindings;
    if (from === undefined || bindings === undefined || resolveSpecifier(file.path, from) !== SHEET_MODULE) {
      continue;
    }
    if (isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.set(element.name.text, (element.propertyName ?? element.name).text);
      }
    }
    if (isNamespaceImport(bindings)) {
      for (const exported of SHEET_EXPORTS) names.set(`${bindings.name.text}.${exported}`, exported);
    }
  }
  return names;
}

/** Visits `node` and everything under it, in source order. */
function walk(node: Node, each: (node: Node) => void): void {
  each(node);
  for (const child of childrenOf(node)) walk(child, each);
}

/** Whether `node` is a function: a declaration, an expression or an arrow. */
function isFunction(node: Node): boolean {
  return isFunctionDeclaration(node) || isFunctionExpression(node) || isArrowFunction(node);
}

/**
 * The file's own named declarations, by name, each with what it holds: a function or a class
 * itself, a variable its initializer (each name a destructuring binds, the whole initializer). A
 * name declared twice keeps both.
 */
function ownDeclarations(file: Parsed): Map<string, Node[]> {
  const declared = new Map<string, Node[]>();
  const add = (name: string, value: Node): void => {
    declared.set(name, [...(declared.get(name) ?? []), value]);
  };
  walk(file.tree, (node) => {
    if ((isFunctionDeclaration(node) || isClassDeclaration(node)) && node.name !== undefined) {
      add(node.name.text, node);
    }
    if (isVariableDeclaration(node) && node.initializer !== undefined) {
      const { initializer } = node;
      if (isIdentifier(node.name)) add(node.name.text, initializer);
      else {
        walk(node.name, (part) => {
          if (isBindingElement(part) && part.name !== undefined && isIdentifier(part.name)) {
            add(part.name.text, initializer);
          }
        });
      }
    }
  });
  return declared;
}

/**
 * The names tests and describes are written with, each → the one it stands for: describe, it and
 * test, and the file's own names for them (`const sheetTest = test.extend(…)`), to a fixed point.
 */
function apiNames(values: ReadonlyMap<string, readonly Node[]>): Map<string, string> {
  const names = new Map([...TEST_API].map((name) => [name, name]));
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, nodes] of values) {
      const kinds = new Set(nodes.map((node) => names.get(chainRoot(node) ?? '')));
      const [kind] = kinds;
      if (!names.has(name) && kinds.size === 1 && kind !== undefined) {
        names.set(name, kind);
        changed = true;
      }
    }
  }
  return names;
}

/** What one file's names are: its imports from lib/testing/sheet, and its own declarations. */
interface Names {
  file: Parsed;
  imports: ReadonlyMap<string, string>;
  values: ReadonlyMap<string, readonly Node[]>;
}

/** One file being judged: its names, its functions, its names for tests, and what opens something. */
interface Scan extends Names {
  /** The file's own functions by name, and each function node (walked only where it is used). */
  functions: ReadonlyMap<string, readonly Node[]>;
  functionNodes: ReadonlySet<Node>;
  apis: ReadonlyMap<string, string>;
  openers: ReadonlySet<string>;
}

/** The named calls (`f(…)`, `ns.f(…)`, not `x.y.f(…)`) under `node`, each with where it starts. */
function namedCalls(file: Parsed, node: Node): { name: string; at: number }[] {
  const calls: { name: string; at: number }[] = [];
  walk(node, (inner) => {
    const name = isCallExpression(inner) ? referenceName(inner.expression) : undefined;
    if (name !== undefined) calls.push({ name, at: inner.getStart(file.tree) });
  });
  return calls;
}

interface Settlers {
  /** Names that end a sheet test in full (unmount, then let focus come back). */
  teardown: Set<string>;
  /** Names whose call lets focus come back. */
  settle: Set<string>;
}

/** Whether `hook`, an afterEach's argument or a function, ends a sheet test in full. */
function endsInFull(file: Parsed, hook: Node, known: Settlers): boolean {
  if (!isFunction(hook)) return known.teardown.has(referenceName(hook) ?? '');
  const calls = namedCalls(file, hook);
  if (calls.some((call) => known.teardown.has(call.name))) return true;
  const lastCleanup = Math.max(-1, ...calls.filter((call) => call.name === 'cleanup').map((call) => call.at));
  return lastCleanup !== -1 && calls.some((call) => known.settle.has(call.name) && call.at > lastCleanup);
}

/**
 * What the file's names do, to a fixed point: which end a test in full, and which settle. A name
 * declared twice does either only if each of its functions does.
 */
function settlers(scan: Scan): Settlers {
  const { file, functions } = scan;
  const imported = [...scan.imports];
  const named = (exported: string) =>
    imported.filter(([, name]) => name === exported).map(([local]) => local);
  const known: Settlers = {
    teardown: new Set(named('afterSheetTest')),
    settle: new Set([...named('afterSheetTest'), ...named('focusReturned'), ...named('sheetsClosed')]),
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, bodies] of functions) {
      if (!known.teardown.has(name) && bodies.every((body) => endsInFull(file, body, known))) {
        known.teardown.add(name);
        changed = true;
      }
      const settles = (body: Node) => namedCalls(file, body).some((call) => known.settle.has(call.name));
      if (!known.settle.has(name) && bodies.every((body) => settles(body))) {
        known.settle.add(name);
        changed = true;
      }
    }
  }
  return known;
}

/** Whether `node` is where a name is declared or a property is named, not a use of it. */
function isDeclarationName(node: Node): boolean {
  const { parent } = node;
  return (
    (isVariableDeclaration(parent) && parent.name === node) ||
    (isFunctionDeclaration(parent) && parent.name === node) ||
    (isClassDeclaration(parent) && parent.name === node) ||
    (isParameterDeclaration(parent) && parent.name === node) ||
    (isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) ||
    (isPropertyAccessExpression(parent) && parent.name === node) ||
    (isPropertyAssignment(parent) && parent.name === node) ||
    isImportSpecifier(parent)
  );
}

/**
 * What `node` may hold: itself, unwrapped from parentheses and casts; for a name of the file's own,
 * each value it is declared with (one step).
 */
function valuesOf(names: Names, node: Node): Node[] {
  const bare = unwrap(node);
  const declared = isIdentifier(bare) ? names.values.get(bare.text) : undefined;
  return declared === undefined ? [bare] : declared.map((value) => unwrap(value));
}

/** Whether a call stubs the screen size: `stubViewport(…)` under any name or path it is reached by. */
function stubsViewport(names: Names, callee: Node): boolean {
  return (
    calleeName(callee) === 'stubViewport' || names.imports.get(referenceName(callee) ?? '') === 'stubViewport'
  );
}

/** The sign that `node` itself opens something, if it does. */
function signOf(names: Names, node: Node, openers: ReadonlySet<string>): string | undefined {
  const { file } = names;
  if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) {
    const tag = textOf(file, node.tagName);
    return tag.split('.').some((part) => OVERLAY_NAME.test(part)) ? `<${tag}` : undefined;
  }
  if (isCallExpression(node)) {
    if (stubsViewport(names, node.expression)) return 'stubViewport(';
    const name = calleeName(node.expression) ?? '';
    const [first] = node.arguments;
    const held = first === undefined ? [] : valuesOf(names, first);
    if (ROLE_QUERY.test(name) && held.some((value) => ROLES.has(stringValue(value) ?? ''))) {
      return `ByRole(${textOf(file, first ?? node)})`;
    }
    if (SELECTOR_CALLS.has(name)) {
      const selector = held
        .map((value) => ROLE_SELECTOR.exec(textOf(file, value))?.[0])
        .find((found) => found !== undefined);
      if (selector !== undefined) return selector;
    }
  }
  if (isIdentifier(node) && openers.has(node.text) && !isDeclarationName(node)) {
    return `${node.text} (opens)`;
  }
  return undefined;
}

/** The first sign under `node` (itself included, in source order) that it opens something. */
function firstSign(names: Names, node: Node, openers: ReadonlySet<string>): string | undefined {
  const own = signOf(names, node, openers);
  if (own !== undefined) return own;
  for (const child of childrenOf(node)) {
    const found = firstSign(names, child, openers);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The names of the file's own functions, classes and values that open something, to a fixed point. */
function openingValues(names: Names): Set<string> {
  const openers = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, nodes] of names.values) {
      if (!openers.has(name) && nodes.some((node) => firstSign(names, node, openers) !== undefined)) {
        openers.add(name);
        changed = true;
      }
    }
  }
  return openers;
}

/** Everything about one parsed file that the walk reads. */
function scanOf(file: Parsed): Scan {
  const values = ownDeclarations(file);
  const names: Names = { file, imports: sheetImports(file), values };
  const functions = new Map(
    [...values]
      .map(([name, nodes]): [string, Node[]] => [name, nodes.filter((node) => isFunction(node))])
      .filter(([, nodes]) => nodes.length > 0),
  );
  return {
    ...names,
    functions,
    functionNodes: new Set([...functions.values()].flat()),
    apis: apiNames(values),
    openers: openingValues(names),
  };
}

interface Block {
  title: string;
  line: number;
  /** Signs that its own code opens something (the file's: only in its tests and before hooks). */
  signs: { at: number; text: string }[];
  /** Its afterEach arguments, and its before hooks' arguments. */
  after: Node[];
  before: Node[];
  /** Where its first test starts; undefined when it has no tests of its own. */
  firstTest: number | undefined;
  children: Block[];
  /** The file's functions walked as part of it, each → whether its hooks counted. */
  followed: Map<Node, boolean>;
}

function newBlock(title: string, line: number): Block {
  return {
    title,
    line,
    signs: [],
    after: [],
    before: [],
    firstTest: undefined,
    children: [],
    followed: new Map(),
  };
}

/**
 * A describe, it or test call (with its chain, under any of the file's names for it), split into
 * what it is, its title and its body. A body may be passed by reference (`describe('t', suite)`,
 * `it('t', openSheet)`, `it('t', withX(async () => …))`): then its last argument stands for it.
 */
function testApiCall(
  file: Parsed,
  apis: ReadonlyMap<string, string>,
  node: Node,
): { kind: string; title: string; body: Node } | undefined {
  if (!isCallExpression(node)) return undefined;
  const kind = apis.get(chainRoot(node.expression) ?? '');
  const { arguments: args } = node;
  const inline = args.findLast((argument) => isArrowFunction(argument) || isFunctionExpression(argument));
  const body = inline ?? (args.length >= 2 ? args.at(-1) : undefined);
  if (kind === undefined || body === undefined) return undefined;
  const [first] = args;
  return { kind, title: stringValue(first) ?? (first === undefined ? '' : textOf(file, first)), body };
}

/** A hook call: which hook, and what it runs. */
function hookOf(node: Node): { name: string; argument: Node } | undefined {
  if (!isCallExpression(node) || !isIdentifier(node.expression) || !HOOKS.has(node.expression.text)) {
    return undefined;
  }
  const [argument] = node.arguments;
  return argument === undefined ? undefined : { name: node.expression.text, argument };
}

/**
 * What a body runs: each of its statements, marked direct when it is an expression of the body's
 * own (where a hook belongs to the block). An arrow's expression body is its one direct statement;
 * a body that is not a function (`withX(() => …)`) has none.
 */
function statementsOf(body: Node): { node: Node; direct: boolean }[] {
  if (isSourceFile(body)) return body.statements.map((statement) => asStatement(statement));
  if (isFunctionDeclaration(body) || isFunctionExpression(body) || isArrowFunction(body)) {
    const inner = body.body;
    if (inner === undefined) return [];
    if (isBlock(inner)) return inner.statements.map((statement) => asStatement(statement));
    return [{ node: inner, direct: true }];
  }
  return [{ node: body, direct: false }];
}

function asStatement(statement: Node): { node: Node; direct: boolean } {
  return isExpressionStatement(statement)
    ? { node: statement.expression, direct: true }
    : { node: statement, direct: false };
}

/** Where the walk is: the block it fills, whether signs count there, and the functions it came through. */
interface Place {
  block: Block;
  /** In a describe always; in the file, only in its tests and before hooks. */
  counts: boolean;
  /** The file's functions being walked on the way here, so a function that reaches itself ends. */
  through: ReadonlySet<Node>;
}

/**
 * Walks the file's own function(s) named `name` as part of `place`'s block, where they are used.
 * Their hooks count only when the use is a statement of the block's own body (`direct`), and only
 * when the name is one function's.
 */
function follow(scan: Scan, name: string, place: Place, direct: boolean): void {
  const bodies = scan.functions.get(name) ?? [];
  const hooksCount = direct && bodies.length === 1;
  for (const body of bodies) {
    const seen = place.block.followed.get(body);
    if (place.through.has(body) || seen === true || (seen === false && !hooksCount)) continue;
    place.block.followed.set(body, hooksCount);
    const inner: Place = { ...place, through: new Set([...place.through, body]) };
    for (const statement of statementsOf(body)) {
      visit(scan, statement.node, inner, hooksCount && statement.direct);
    }
  }
}

/** Walks a describe call found in `place`'s block: a block of its own, its body and its chain. */
function visitDescribe(scan: Scan, node: Node, describe: { title: string; body: Node }, place: Place): void {
  const { file } = scan;
  const child = newBlock(describe.title, lineAt(file.text, node.getStart(file.tree)));
  place.block.children.push(child);
  const inner: Place = { block: child, counts: true, through: place.through };
  // Its chain and table (`describe.each([<Sheet />])`) are its own code too.
  for (const part of childrenOf(node)) {
    if (part !== describe.body) visit(scan, part, inner, false);
  }
  if (isIdentifier(describe.body)) {
    follow(scan, describe.body.text, inner, true);
    return;
  }
  for (const statement of statementsOf(describe.body)) {
    visit(scan, statement.node, inner, statement.direct);
  }
}

/**
 * Notes what `node` itself is in `place`'s block: a test, a hook (it belongs to the block only when
 * `direct`), a sign. Gives the place its children are in: a test or a before hook makes signs count.
 */
function note(scan: Scan, node: Node, place: Place, what: { isTest: boolean; direct: boolean }): Place {
  const { block } = place;
  const at = node.getStart(scan.file.tree);
  if (what.isTest && (block.firstTest === undefined || at < block.firstTest)) block.firstTest = at;
  const hook = hookOf(node);
  if (hook !== undefined && what.direct) {
    if (hook.name === AFTER) block.after.push(hook.argument);
    if (BEFORE.has(hook.name)) block.before.push(hook.argument);
  }
  const counts = place.counts || what.isTest || (hook !== undefined && BEFORE.has(hook.name));
  const sign = counts ? signOf(scan, node, scan.openers) : undefined;
  if (sign !== undefined) block.signs.push({ at, text: sign });
  return counts === place.counts ? place : { ...place, counts };
}

/**
 * Walks `node`, a part of `place`'s block: its tests, the describes in it (blocks of their own), its
 * hooks (only `direct`: a statement of the block's own body), its signs, and the file's functions it
 * uses.
 */
function visit(scan: Scan, node: Node, place: Place, direct: boolean): void {
  // A function of the file's is walked where it is used, as part of the block that uses it.
  if (scan.functionNodes.has(node)) return;
  const api = testApiCall(scan.file, scan.apis, node);
  if (api?.kind === 'describe') {
    visitDescribe(scan, node, api, place);
    return;
  }
  const here = note(scan, node, place, { isTest: api !== undefined, direct });
  if (direct && isCallExpression(node) && isIdentifier(node.expression)) {
    follow(scan, node.expression.text, here, true);
  }
  if (isIdentifier(node) && !isDeclarationName(node)) follow(scan, node.text, here, false);
  for (const child of childrenOf(node)) visit(scan, child, here, false);
}

/** The findings for one parsed file. */
function judge(file: Parsed): UnsettledBlock[] {
  const scan = scanOf(file);
  const known = settlers(scan);
  const root = newBlock('(file)', 1);
  const top: Place = { block: root, counts: false, through: new Set() };
  for (const statement of statementsOf(file.tree)) visit(scan, statement.node, top, statement.direct);
  const found = new Map<string, UnsettledBlock>();
  const beforeSign = (block: Block): string | undefined =>
    block.before.map((hook) => firstSign(scan, hook, scan.openers)).find((sign) => sign !== undefined);
  const report = (block: Block, settledAbove: boolean, openedAbove?: string): void => {
    const settled = settledAbove || block.after.some((hook) => endsInFull(file, hook, known));
    const inherited = openedAbove ?? beforeSign(block);
    const opens = block.signs.toSorted((a, b) => a.at - b.at)[0]?.text ?? inherited;
    if (block.firstTest !== undefined && opens !== undefined && !settled) {
      const line = block === root ? lineAt(file.text, block.firstTest) : block.line;
      // A function of describes used by two blocks gives the same block twice: report it once.
      found.set(`${line}:${block.title}`, { line, title: block.title, opens });
    }
    for (const child of block.children) report(child, settled, inherited);
  };
  report(root, false);
  return [...found.values()].toSorted((a, b) => a.line - b.line);
}

/**
 * The findings for each of `files` (path → source; a path as the web app's test project sees it,
 * e.g. `/apps/web/src/…/x.test.tsx`), read by one run of TypeScript's parser.
 */
export function findUnsettledSheetTestsInFiles(
  files: Readonly<Record<string, string>>,
): Record<string, UnsettledBlock[]> {
  const tsconfig = {
    compilerOptions: {
      jsx: 'preserve',
      noLib: true,
      noResolve: true,
      types: [],
      target: 'esnext',
      module: 'esnext',
    },
    files: Object.keys(files).map((path) => virtualPath(path)),
  };
  const fs = createVirtualFileSystem({
    [TSCONFIG]: JSON.stringify(tsconfig),
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [virtualPath(path), text])),
  });
  const api = new API({ cwd: VIRTUAL_ROOT, fs });
  try {
    const findings = readAll(api, files);
    api.close();
    return findings;
  } catch (error) {
    closeAfterFailure(api);
    throw error;
  }
}

/**
 * Closes the parser after a failure, keeping that failure the one reported. When the compiler process
 * has died, `close()` itself throws (releasing its snapshots needs the process) before it closes the
 * client: so its error is dropped, and the client underneath is closed all the same, so the process's
 * pipes do not outlive the test. (`client` is the API's private field; this reaches it on purpose.)
 */
export function closeAfterFailure(api: { close: () => void }): void {
  try {
    api.close();
  } catch {
    const client: unknown = Reflect.get(api, 'client');
    if (isClosable(client)) client.close();
  }
}

function isClosable(value: unknown): value is { close: () => void } {
  return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'close') === 'function';
}

/** Each file's findings, from one snapshot of the virtual project. */
function readAll(api: API, files: Readonly<Record<string, string>>): Record<string, UnsettledBlock[]> {
  const [project] = api.updateSnapshot({ openProjects: [TSCONFIG] }).getProjects();
  if (project === undefined) throw new Error('TypeScript opened no project for the files');
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => {
      const tree = project.program.getSourceFile(virtualPath(path));
      const [broken] = project.program.getSyntacticDiagnostics(virtualPath(path));
      if (tree === undefined || broken !== undefined) {
        const line = broken === undefined ? 1 : lineAt(text, broken.pos);
        return [path, [{ line, title: '(unreadable)', opens: broken?.text ?? 'TypeScript did not read it' }]];
      }
      return [path, judge({ path, text, tree })];
    }),
  );
}

/** The findings for one test file's source (`path` as the test project sees it). */
export function findUnsettledSheetTests(source: string, path = '/fixture.test.tsx'): UnsettledBlock[] {
  return findUnsettledSheetTestsInFiles({ [path]: source })[path] ?? [];
}
