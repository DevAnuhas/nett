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
 * May open one: its tests or hooks, a before hook of a block around it, or a function or value of
 * the file's that they use, call `stubViewport` (as a member too), render an element with an
 * overlay's name in any segment (`…Sheet`, `…Picker`, `…Confirm…`, `…Menu`, `…Popover`, `…Dialog`,
 * `…Drawer`, `…Select`, `…Command`; `<Dialog.Root>`), look one up by role (`dialog`, `alertdialog`,
 * `listbox`, `menu`, `menuitem`, `option`; type arguments or not), or select one by `[role=…]` (in a
 * string, a template, or strings joined with `+`). Only bare `describe`, `it` and `test` calls are
 * blocks and tests, with their chains (`.each`, `.for`, `.skipIf`, `.runIf`, a tagged-template
 * `.each`); a method that shares the name is not. A test's body may be passed by reference.
 *
 * Settles focus: an afterEach of the block, of a block around it, or of the file, is
 * `afterSheetTest` or calls it, or calls `focusReturned` or `sheetsClosed` after its own last bare
 * `cleanup()`. Settling before the unmount, or in a separate hook, does not count: Vitest runs
 * after hooks last registered first. Those names count only as imported from lib/testing/sheet; a
 * function of the file's own (an arrow function too) counts by what its body does.
 */
import type { Node, SourceFile } from 'typescript/unstable/ast';
import {
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isImportSpecifier,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isNamedImports,
  isNoSubstitutionTemplateLiteral,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isStringLiteral,
  isTaggedTemplateExpression,
  isTemplateExpression,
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
const ROLE_SELECTOR = /\[role=(?<quote>['"]?)(?:dialog|alertdialog|listbox|menu|menuitem|option)\k<quote>\]/u;
const OVERLAY_NAME = /^\w*(?:Sheet|Picker|Confirm\w*|Menu|Popover|Dialog|Drawer|Select|Command)$/u;
const TEST_API: ReadonlySet<string> = new Set(['describe', 'it', 'test']);
const AFTER = 'afterEach';
const BEFORE: ReadonlySet<string> = new Set(['beforeEach', 'beforeAll']);
const HOOKS: ReadonlySet<string> = new Set([AFTER, 'afterAll', ...BEFORE]);
/** lib/testing/sheet, as a path in the web app (`@/` is apps/web/src). */
const SHEET_MODULE = '/apps/web/src/lib/testing/sheet';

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

/** The nodes directly under `node`, in source order. */
function childrenOf(node: Node): Node[] {
  const list: Node[] = [];
  node.forEachChild((child) => {
    list.push(child);
  });
  return list;
}

/** The name a call is made by: `f(…)` → f, `a.b.f(…)` → f. */
function calleeName(callee: Node): string | undefined {
  if (isIdentifier(callee)) return callee.text;
  if (isPropertyAccessExpression(callee)) return callee.name.text;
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

/** What the file imports from lib/testing/sheet: local name → exported name. */
function sheetImports(file: Parsed): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of childrenOf(file.tree)) {
    if (!isImportDeclaration(statement)) continue;
    const from = stringValue(statement.moduleSpecifier);
    const bindings = statement.importClause?.namedBindings;
    if (from === undefined || resolveSpecifier(file.path, from) !== SHEET_MODULE) continue;
    if (bindings !== undefined && isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.set(element.name.text, (element.propertyName ?? element.name).text);
      }
    }
  }
  return names;
}

/** Visits `node` and everything under it, in source order. */
function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const child of childrenOf(node)) walk(child, visit);
}

/** The file's own functions: `function name() {}` and `const name = () => …` / `function () {}`. */
function ownFunctions(file: Parsed): Map<string, Node> {
  const functions = new Map<string, Node>();
  walk(file.tree, (node) => {
    if (isFunctionDeclaration(node) && node.name !== undefined) functions.set(node.name.text, node);
    if (
      isVariableDeclaration(node) &&
      isIdentifier(node.name) &&
      node.initializer !== undefined &&
      (isArrowFunction(node.initializer) || isFunctionExpression(node.initializer))
    ) {
      functions.set(node.name.text, node.initializer);
    }
  });
  return functions;
}

/**
 * The file's own named values that may open something: every function, and every variable's
 * initializer, whatever it holds (an element, an object of methods, a wrapped function).
 */
function ownValues(file: Parsed): Map<string, Node> {
  const values = new Map<string, Node>();
  walk(file.tree, (node) => {
    if (isFunctionDeclaration(node) && node.name !== undefined) values.set(node.name.text, node);
    if (isVariableDeclaration(node) && isIdentifier(node.name) && node.initializer !== undefined) {
      values.set(node.name.text, node.initializer);
    }
  });
  return values;
}

/** The bare calls (`f(…)`, not `x.f(…)`) under `node`, by name, each with where it starts. */
function bareCalls(file: Parsed, node: Node): { name: string; at: number }[] {
  const calls: { name: string; at: number }[] = [];
  walk(node, (inner) => {
    if (isCallExpression(inner) && isIdentifier(inner.expression)) {
      calls.push({ name: inner.expression.text, at: inner.getStart(file.tree) });
    }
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
  if (isIdentifier(hook)) return known.teardown.has(hook.text);
  if (!isArrowFunction(hook) && !isFunctionExpression(hook) && !isFunctionDeclaration(hook)) return false;
  const calls = bareCalls(file, hook);
  if (calls.some((call) => known.teardown.has(call.name))) return true;
  const lastCleanup = Math.max(-1, ...calls.filter((call) => call.name === 'cleanup').map((call) => call.at));
  return lastCleanup !== -1 && calls.some((call) => known.settle.has(call.name) && call.at > lastCleanup);
}

/** What the file's names do, to a fixed point: which end a test in full, and which settle. */
function settlers(file: Parsed, functions: ReadonlyMap<string, Node>): Settlers {
  const imported = [...sheetImports(file)];
  const named = (exported: string) =>
    imported.filter(([, name]) => name === exported).map(([local]) => local);
  const known: Settlers = {
    teardown: new Set(named('afterSheetTest')),
    settle: new Set([...named('afterSheetTest'), ...named('focusReturned'), ...named('sheetsClosed')]),
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, body] of functions) {
      if (!known.teardown.has(name) && endsInFull(file, body, known)) {
        known.teardown.add(name);
        changed = true;
      }
      if (!known.settle.has(name) && bareCalls(file, body).some((call) => known.settle.has(call.name))) {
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
    (isParameterDeclaration(parent) && parent.name === node) ||
    (isPropertyAccessExpression(parent) && parent.name === node) ||
    (isPropertyAssignment(parent) && parent.name === node) ||
    isImportSpecifier(parent)
  );
}

/**
 * The text a selector argument may hold: a string, a template (substitutions and all), or each
 * string of a `+` join.
 */
function selectorTexts(file: Parsed, node: Node): string[] {
  const plain = stringValue(node);
  if (plain !== undefined) return [plain];
  if (isTemplateExpression(node)) return [textOf(file, node)];
  if (isBinaryExpression(node) && textOf(file, node.operatorToken) === '+') {
    return [...selectorTexts(file, node.left), ...selectorTexts(file, node.right)];
  }
  return [];
}

/** The sign that `node` itself opens something, if it does. */
function signOf(file: Parsed, node: Node, openers: ReadonlySet<string>): string | undefined {
  if (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) {
    const tag = textOf(file, node.tagName);
    return tag.split('.').some((part) => OVERLAY_NAME.test(part)) ? `<${tag}` : undefined;
  }
  if (isCallExpression(node)) {
    const name = calleeName(node.expression);
    const [first] = node.arguments;
    if (name === 'stubViewport') return 'stubViewport(';
    if (name !== undefined && ROLE_QUERY.test(name) && ROLES.has(stringValue(first) ?? '')) {
      return `ByRole(${textOf(file, first ?? node)})`;
    }
    if (name !== undefined && SELECTOR_CALLS.has(name) && first !== undefined) {
      const selector = selectorTexts(file, first)
        .map((text) => ROLE_SELECTOR.exec(text)?.[0])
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
function firstSign(file: Parsed, node: Node, openers: ReadonlySet<string>): string | undefined {
  const own = signOf(file, node, openers);
  if (own !== undefined) return own;
  for (const child of childrenOf(node)) {
    const found = firstSign(file, child, openers);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The names of the file's own functions and values that open something, to a fixed point. */
function openingValues(file: Parsed, values: ReadonlyMap<string, Node>): Set<string> {
  const openers = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, body] of values) {
      if (!openers.has(name) && firstSign(file, body, openers) !== undefined) {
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
  /** Signs that its own code opens something (the file's: only in its tests and before hooks). */
  signs: { at: number; text: string }[];
  /** Its afterEach arguments, and its before hooks' arguments. */
  after: Node[];
  before: Node[];
  /** Where its first test starts; undefined when it has no tests of its own. */
  firstTest: number | undefined;
  children: Block[];
}

/**
 * A describe, it or test call (with its chain), split into what it is, its title and its body. A
 * test's body may be passed by reference (`it('t', openSheet)`, `it('t', withX(async () => …))`):
 * then its last argument stands for it.
 */
function testApiCall(file: Parsed, node: Node): { kind: string; title: string; body: Node } | undefined {
  if (!isCallExpression(node)) return undefined;
  const kind = chainRoot(node.expression);
  const { arguments: args } = node;
  const inline = args.findLast((argument) => isArrowFunction(argument) || isFunctionExpression(argument));
  const body = inline ?? (kind !== 'describe' && args.length >= 2 ? args.at(-1) : undefined);
  if (kind === undefined || !TEST_API.has(kind) || body === undefined) return undefined;
  const [first] = node.arguments;
  return { kind, title: stringValue(first) ?? (first === undefined ? '' : textOf(file, first)), body };
}

/** One file being judged: its text and tree, and its own functions that open something. */
interface Scan {
  file: Parsed;
  openers: ReadonlySet<string>;
}

/** The tree of blocks under `node` (the file, or a describe's body), with their hooks, tests and signs. */
function blocksOf(scan: Scan, node: Node, block: Block, isFile: boolean): void {
  const { file, openers } = scan;
  const visit = (inner: Node, counts: boolean): void => {
    const api = testApiCall(file, inner);
    if (api?.kind === 'describe') {
      const child: Block = {
        title: api.title,
        line: lineAt(file.text, inner.getStart(file.tree)),
        signs: [],
        after: [],
        before: [],
        firstTest: undefined,
        children: [],
      };
      block.children.push(child);
      blocksOf(scan, api.body, child, false);
      return;
    }
    if (api !== undefined) block.firstTest ??= inner.getStart(file.tree);
    const hook =
      isCallExpression(inner) && isIdentifier(inner.expression) ? inner.expression.text : undefined;
    const [argument] = isCallExpression(inner) ? inner.arguments : [];
    if (hook !== undefined && HOOKS.has(hook) && argument !== undefined) {
      if (hook === AFTER) block.after.push(argument);
      if (BEFORE.has(hook)) block.before.push(argument);
    }
    // In a describe all its own code counts; in the file, only its tests and before hooks do (not
    // the helpers and imports around them).
    const nowCounts = counts || api !== undefined || (hook !== undefined && BEFORE.has(hook));
    const sign = nowCounts ? signOf(file, inner, openers) : undefined;
    if (sign !== undefined) block.signs.push({ at: inner.getStart(file.tree), text: sign });
    for (const child of childrenOf(inner)) visit(child, nowCounts);
  };
  for (const child of childrenOf(node)) visit(child, !isFile);
}

/** The findings for one parsed file. */
function judge(file: Parsed): UnsettledBlock[] {
  const known = settlers(file, ownFunctions(file));
  const openers = openingValues(file, ownValues(file));
  const root: Block = {
    title: '(file)',
    line: 1,
    signs: [],
    after: [],
    before: [],
    firstTest: undefined,
    children: [],
  };
  blocksOf({ file, openers }, file.tree, root, true);
  const found: UnsettledBlock[] = [];
  const beforeSign = (block: Block): string | undefined =>
    block.before.map((hook) => firstSign(file, hook, openers)).find((sign) => sign !== undefined);
  const visit = (block: Block, settledAbove: boolean, openedAbove?: string): void => {
    const settled = settledAbove || block.after.some((hook) => endsInFull(file, hook, known));
    const inherited = openedAbove ?? beforeSign(block);
    const opens = block.signs.toSorted((a, b) => a.at - b.at)[0]?.text ?? inherited;
    if (block.firstTest !== undefined && opens !== undefined && !settled) {
      const line = block === root ? lineAt(file.text, block.firstTest) : block.line;
      found.push({ line, title: block.title, opens });
    }
    for (const child of block.children) visit(child, settled, inherited);
  };
  visit(root, false);
  return found.toSorted((a, b) => a.line - b.line);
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
