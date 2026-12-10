/**
 * Test hygiene under vitest's `isolate: false`: a test that opens a sheet, picker or confirmation
 * must let Radix give focus back after it unmounts, before the next test starts, or that late focus
 * move lands in the next test. This finds each describe block (at any depth), and the file's own
 * top-level tests, that may open one but whose after hooks never settle focus.
 *
 * It reads each file's syntax tree from TypeScript's own parser (`./syntax`: 7.x runs it in its
 * native compiler, one process for the whole batch), so strings, regular expressions, comments and
 * JSX text are never mistaken for code. A file that does not parse is a finding of its own,
 * "(unreadable)". It imports `typescript/unstable/*`, so `typescript` stays pinned to an exact
 * version (DECISIONS).
 *
 * Vitest's names: `describe`, `it`, `test` and the hooks, bare (vitest's globals), imported under
 * another name (`beforeEach as setup`) or through a namespace import (`vitest.describe`), or kept
 * under a name of the file's bound once (`const setup = beforeEach`). vitest's `suite` is its
 * describe when imported, and so are `test.describe` and `test.suite`. A hook as a member of a test
 * (`test.beforeEach`, `sheetTest.afterEach`) is a hook, not a test.
 *
 * Blocks and tests: `describe`, `it` and `test` calls, with their chains (`.each`, `.for`,
 * `.skipIf`, `.runIf`, a tagged-template `.each`), and the file's own names for them (`const
 * sheetTest = test.extend(…)`); a method that shares the name is not one. A body may be passed by
 * reference: `describe('t', suite)` reads the file's function `suite` as the describe's body, and
 * `it('t', openSheet)` reads `openSheet` as the test's. A describe whose body is not in this file
 * (`describe('t', importedSuite)`, `suites.x`) is reported, "its body is not in this file", when it
 * or a block around it (the file included) opens something and nothing around it settles.
 *
 * Hooks: an afterEach or an aroundEach belongs to a block when it is a direct statement of the
 * block's own body (the file's, for the file), or of a function of the file's that such a statement
 * calls (`useSheetTeardown();`), with no `return` or `throw` before it that may end that body early.
 * A hook that runs before tests (beforeEach, beforeAll, and aroundEach and aroundAll, which run
 * around them) opens for the block it is written in wherever it is: in a loop, a condition, a
 * callback, or a function of the file's that the block uses. An aroundEach given a function of the
 * file's by name (`aroundEach(wrap)`) is read as that function.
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
 * Settles focus: of what runs after each of a block's tests, this reads the afterEach hooks and the
 * code after `await run()` in the aroundEach hooks, and judges them as one chain, in the order
 * Vitest runs them (its default `sequence.hooks: 'stack'`, which this repo keeps, with no setup
 * file for the web tests): the block's afterEach hooks, last registered first; then each block's
 * around it, inner to outer, and the file's; then the code after `await run()` in each aroundEach,
 * inner to outer. Vitest runs more after a test than this reads (see the limits). The chain settles
 * when its last unmount is a direct statement of its hook, an awaited teardown or settle call
 * follows it in the chain (a teardown follows its own unmount), and nothing opens after the last of
 * those. An unmount is a `cleanup()`, a teardown, or a call to a function of the file's that makes
 * one anywhere in its body, and the last is the last anywhere in the chain, a condition or a
 * callback included. A teardown is `afterSheetTest`, or a function of the file's whose own code
 * settles that way; a settle call is `focusReturned`, `sheetsClosed`, or a function of the file's
 * that awaits one with nothing opening or unmounting after it. A direct statement is one of the
 * hook's own, with no early exit before it (`await f();`, `return f();`, `() => f()`): a call the
 * hook does not wait for, or one in a condition, a loop or a callback, settles nothing. An
 * afterEach given a name does what the name does (Vitest waits for it). An aroundAll runs once
 * around all of a block's tests, so (as an afterAll) it settles none of them. Those names count
 * only as imported from lib/testing/sheet (by name, by alias or through a namespace import).
 *
 * Known limits. These flag a block that may in fact settle:
 * - Names are matched by name, not by scope. A function's afterEach hooks count, and it settles,
 *   only when its name is bound once in the file (its overloads and implementation are one). Any
 *   other binding of the name (a function declaration, a class declaration, a variable, a parameter,
 *   a destructured name, an import; not a function or class expression's own name), or any
 *   assignment to it after its declaration (`td = …`, `[td] = …`, `for (td of …)`), means neither
 *   counts. A name opens if anything of the file's bound to it does.
 * - An afterEach that is not a direct statement of its block (in a loop, `forEach(suite)`, a
 *   condition, after an early `return`) counts for no block, and a before hook opens even where it
 *   may never run (`if (false) beforeEach(…)`).
 * - Settling in a `try`/`finally` does not count. An aroundEach that runs its test inside another
 *   call (`await wrap(() => run())`) settles nothing, and all of its openings and unmounts count as
 *   after the test.
 * - vitest's global `suite`, not imported, is not read as a describe: its hooks count for no block.
 * - A describe whose body is not in this file is reported even if that body settles itself.
 *
 * These miss a block that opens one:
 * - A helper imported from another file is not read (lib/testing/sheet's names aside), except as a
 *   describe's body (above). Wrapping one (`describe('t', () => { sharedSuite(); })`, or a function
 *   of the file's that calls it) sidesteps that report; `describe('t', sharedSuite)` is caught. An
 *   aroundEach given an imported function, or a name bound more than once, is not read either.
 * - A lib/testing/sheet name rebound in a nested scope is still trusted as the import:
 *   `const afterSheetTest = () => {}`, a `({ afterSheetTest }) =>` parameter, a function with a
 *   parameter named like one (`async function settleWith(focusReturned) { … }`), or a namespace
 *   shadowed by a parameter. Lint's `no-shadow` rejects each of these.
 * - An overlay inside a component of another name (`RevokeButton`, `DateRangeFilter`, `CountCash`),
 *   opened by a click and never queried by role.
 * - A constant is followed one step, and not from inside a template or a join (`` `${DIALOG} li` ``).
 * - A selector with another attribute operator (`[role~=dialog]`), and a role or tag built at run
 *   time, are not seen.
 * - A bare `cleanup()` counts as the unmount whatever the name is bound to, and an unmount under
 *   another name after the settle (`rtl.cleanup()`, `await act(cleanup)`) is not seen.
 * - Something opened between the chain's last unmount and its settle passes:
 *   `cleanup(); render(<ConfirmSheet open />); await focusReturned();`.
 * - Phases Vitest runs after a test that this does not read: a function a beforeEach returns, a
 *   `test.extend` fixture's teardown, `onTestFinished` and `onTestFailed`; and after a block's last
 *   test, `afterAll`, the code after an aroundAll's `await run()`, and a function a beforeAll
 *   returns. An unmount or an opening there is missed; a settle there does not count, so
 *   `beforeEach(() => { stubViewport(true); return afterSheetTest; })` is flagged though it settles.
 * - A hook from a setup file, or another hook order (`sequence.hooks` in a config, or `vi.setConfig`
 *   at run time), would change the chain; neither is read (the web tests have neither).
 */
import type { Node } from 'typescript/unstable/ast';
import {
  isArrowFunction,
  isBindingElement,
  isCallExpression,
  isClassDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isPropertyAccessExpression,
  isTaggedTemplateExpression,
  isVariableDeclaration,
} from 'typescript/unstable/ast/is';
import { lineAt } from './native-controls';
import {
  bindingCounts,
  calleeName,
  childrenOf,
  importedNames,
  isDeclarationName,
  isFunction,
  lastCall,
  readFiles,
  referenceName,
  statementsOf,
  stepsOf,
  stringValue,
  textOf,
  unwrap,
  walk,
} from './syntax';
import type { Parsed } from './syntax';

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
/** Runs around each test: what it does after `await run()` runs after the test. */
const AROUND = 'aroundEach';
/** The hooks that run before tests (in part, for aroundEach and aroundAll), and so may open something. */
const BEFORE: ReadonlySet<string> = new Set(['beforeEach', 'beforeAll', AROUND, 'aroundAll']);
const HOOKS: ReadonlySet<string> = new Set([AFTER, 'afterAll', ...BEFORE]);
/** The members of vitest's test that are its describe (`test.describe`, `test.suite`). */
const DESCRIBE_MEMBERS: ReadonlySet<string> = new Set(['describe', 'suite']);
/** vitest's names this reads: its tests and its hooks. */
const VITEST_NAMES = [...TEST_API, ...HOOKS];
/** lib/testing/sheet, as a path in the web app (`@/` is apps/web/src). */
const SHEET_MODULE = '/apps/web/src/lib/testing/sheet';
/** Its names this reads, for a namespace import of it (`sheet.afterSheetTest`). */
const SHEET_EXPORTS = ['afterSheetTest', 'focusReturned', 'sheetsClosed', 'stubViewport'];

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
  return importedNames(
    file,
    (specifier) => resolveSpecifier(file.path, specifier) === SHEET_MODULE,
    SHEET_EXPORTS,
  );
}

/**
 * The file's names for vitest's tests and hooks, each → the one it stands for: the bare names
 * (vitest's globals), each imported under another (`beforeEach as setup`, `vitest.describe`; vitest's
 * `suite` is its describe), and each of the file's names bound once to one of those (`const setup =
 * beforeEach`), to a fixed point.
 */
function vitestNames(
  file: Parsed,
  values: ReadonlyMap<string, readonly Node[]>,
  bindings: ReadonlyMap<string, number>,
): Map<string, string> {
  const names = new Map(VITEST_NAMES.map((name) => [name, name]));
  const imported = importedNames(file, (specifier) => specifier === 'vitest', [...VITEST_NAMES, 'suite']);
  for (const [local, name] of imported) names.set(local, name === 'suite' ? 'describe' : name);
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, [value]] of values) {
      const kind = value === undefined ? undefined : names.get(referenceName(unwrap(value)) ?? '');
      if (!names.has(name) && bindings.get(name) === 1 && kind !== undefined) {
        names.set(name, kind);
        changed = true;
      }
    }
  }
  return names;
}

/**
 * Which of `apis` a call chain is made with: `describe.each(x)(…)` → describe, `vitest.it.each(…)` →
 * it, `sheetTest(…)` → test, `test.describe(…)` and `test.suite(…)` → describe (vitest's test
 * carries its describe); `pattern.test(…)` → none.
 */
function apiKind(apis: ReadonlyMap<string, string>, callee: Node): string | undefined {
  const named = apis.get(referenceName(callee) ?? '');
  if (named !== undefined) return named;
  if (isPropertyAccessExpression(callee)) {
    const kind = apiKind(apis, callee.expression);
    return kind !== undefined && DESCRIBE_MEMBERS.has(callee.name.text) ? 'describe' : kind;
  }
  if (isCallExpression(callee)) return apiKind(apis, callee.expression);
  if (isTaggedTemplateExpression(callee)) return apiKind(apis, callee.tag);
  return undefined;
}

/**
 * The file's own named declarations, by name, each with what it holds: a function or a class
 * itself (its implementation, not its overloads), a variable its initializer (each name a
 * destructuring binds, the whole initializer). A name declared twice keeps both.
 */
function ownDeclarations(file: Parsed): Map<string, Node[]> {
  const declared = new Map<string, Node[]>();
  const add = (name: string, value: Node): void => {
    declared.set(name, [...(declared.get(name) ?? []), value]);
  };
  walk(file.tree, (node) => {
    // A function's overload signatures have no body: its implementation is the declaration.
    if (isFunctionDeclaration(node) && node.body !== undefined && node.name !== undefined) {
      add(node.name.text, node);
    }
    if (isClassDeclaration(node) && node.name !== undefined) add(node.name.text, node);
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
 * The names tests and describes are written with, each → the one it stands for: vitest's names for
 * describe, it and test, and the file's own names for them (`const sheetTest = test.extend(…)`), to
 * a fixed point.
 */
function apiNames(
  values: ReadonlyMap<string, readonly Node[]>,
  named: ReadonlyMap<string, string>,
): Map<string, string> {
  const names = new Map([...named].filter(([, name]) => TEST_API.has(name)));
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, nodes] of values) {
      const kinds = new Set(nodes.map((node) => apiKind(names, node)));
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
  /** How many times each name is bound in the file (a function counts by name only when once). */
  bindings: ReadonlyMap<string, number>;
  functionNodes: ReadonlySet<Node>;
  /** Its names for vitest's tests and hooks, and for tests and describes (its own included). */
  vitest: ReadonlyMap<string, string>;
  apis: ReadonlyMap<string, string>;
  openers: ReadonlySet<string>;
}

interface Settlers {
  /** Names whose call unmounts: `cleanup`, a teardown, and the file's functions that call one. */
  unmount: Set<string>;
  /** Names that end a sheet test in full (unmount, then let focus come back). */
  teardown: Set<string>;
  /** Names whose call lets focus come back. */
  settle: Set<string>;
}

type Step = ReturnType<typeof stepsOf>[number];

/** One thing an after hook does: opens something, unmounts, or awaits a teardown or settle call. */
interface Mark {
  kind: 'open' | 'unmount' | 'settle';
  /** For an unmount: whether it is a direct statement of its hook, with no early exit before it. */
  direct: boolean;
  /** Where it is in its hook. At one place an opening comes first, then an unmount, then a settle. */
  at: number;
}

const KIND_ORDER = { open: 0, unmount: 1, settle: 2 } as const;

function markAt(kind: Mark['kind'], direct: boolean, node: Node): Mark {
  return { kind, direct, at: node.pos };
}

/** Some code an after hook runs: `code` from `from` on, and its direct statements there. */
interface Region {
  code: Node;
  /** Where it starts: after an aroundEach's `await run()`, or -1 for all of it. */
  from: number;
  steps: readonly Step[];
}

/**
 * What `region` does, in source order: each sign that it opens something, each unmount (direct when
 * it is the call of one of its direct statements), and each awaited teardown or settle among them.
 */
function marksOf(scan: Scan, known: Settlers, region: Region): Mark[] {
  const direct = new Set(region.steps.map((step) => step.call));
  const marks: Mark[] = [];
  walk(region.code, (node) => {
    if (node.pos < region.from) return;
    if (signOf(scan, node, scan.openers) !== undefined) marks.push(markAt('open', false, node));
    if (isCallExpression(node) && known.unmount.has(referenceName(node.expression) ?? '')) {
      marks.push(markAt('unmount', direct.has(node), node));
    }
  });
  for (const step of region.steps) {
    if (step.awaited && (known.teardown.has(step.name) || known.settle.has(step.name))) {
      marks.push(markAt('settle', true, step.call));
    }
  }
  return marks.toSorted((a, b) => a.at - b.at || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

/**
 * What an afterEach's argument does: a function's code; a name by what the name does (Vitest awaits
 * the hook); anything else by its code, with no direct statement.
 */
function afterMarks(scan: Scan, known: Settlers, hook: Node): Mark[] {
  if (isFunction(hook)) return marksOf(scan, known, { code: hook, from: -1, steps: stepsOf(hook) });
  const name = referenceName(hook);
  if (name === undefined) return marksOf(scan, known, { code: hook, from: -1, steps: [] });
  const marks: Mark[] = [];
  if (signOf(scan, hook, scan.openers) !== undefined) marks.push(markAt('open', false, hook));
  if (known.unmount.has(name)) marks.push(markAt('unmount', true, hook));
  if (known.teardown.has(name) || known.settle.has(name)) marks.push(markAt('settle', true, hook));
  return marks;
}

/** The function an aroundEach runs: given inline, or a function of the file's by a name bound once. */
function aroundFunction(scan: Scan, hook: Node): Node | undefined {
  if (isArrowFunction(hook) || isFunctionExpression(hook)) return hook;
  return isIdentifier(hook) && boundOnce(scan, hook.text) ? scan.functions.get(hook.text)?.[0] : undefined;
}

/** The name a function gives its first parameter (an aroundEach's `run`), if it is a plain name. */
function firstParameter(fn: Node): string | undefined {
  if (!isArrowFunction(fn) && !isFunctionExpression(fn) && !isFunctionDeclaration(fn)) return undefined;
  const [first] = fn.parameters;
  return first !== undefined && isIdentifier(first.name) ? first.name.text : undefined;
}

/**
 * What an aroundEach does after its test: its code after its own `await run()` (its first parameter,
 * awaited as a direct statement). When it runs the test some other way (`await wrap(() => run())`),
 * all of its openings and unmounts count as after the test, and none of its settles. A name that is
 * not one function of the file's is not read.
 */
function aroundMarks(scan: Scan, known: Settlers, hook: Node): Mark[] {
  const fn = aroundFunction(scan, hook);
  // A name that is not one function of the file's is not read; other code, with no direct statement.
  if (fn === undefined && isIdentifier(hook)) return [];
  if (fn === undefined) return marksOf(scan, known, { code: hook, from: -1, steps: [] });
  const steps = stepsOf(fn);
  const run = firstParameter(fn);
  const ran = steps.findIndex((step) => step.awaited && step.name === run);
  const after = steps[ran];
  if (after === undefined) return marksOf(scan, known, { code: fn, from: -1, steps: [] });
  return marksOf(scan, known, { code: fn, from: after.call.end, steps: steps.slice(ran + 1) });
}

/**
 * Whether marks, in the order they run, end a test in full: the last unmount is direct, an awaited
 * teardown or settle follows it (a teardown follows its own unmount), and nothing opens after the
 * last of those.
 */
function endsInFull(marks: readonly Mark[]): boolean {
  const unmount = marks.findLastIndex((mark) => mark.kind === 'unmount');
  const settle = marks.findLastIndex((mark) => mark.kind === 'settle');
  const opensAfter = marks.slice(settle + 1).some((mark) => mark.kind === 'open');
  return marks[unmount]?.direct === true && settle > unmount && !opensAfter;
}

/** Whether marks end with an awaited settle: nothing opens or unmounts after the last one. */
function settlesAtEnd(marks: readonly Mark[]): boolean {
  return marks.length > 0 && marks.findLastIndex((mark) => mark.kind === 'settle') === marks.length - 1;
}

/**
 * The file's names that unmount, to a fixed point: `cleanup`, the imported teardown, and each function
 * of the file's that calls one anywhere in its body (any function of the name: an unmount after a
 * settle is what flags a hook).
 */
function unmounts(scan: Scan, teardown: ReadonlySet<string>): Set<string> {
  const names = new Set(['cleanup', ...teardown]);
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, bodies] of scan.functions) {
      if (!names.has(name) && bodies.some((body) => lastCall(body, names) !== undefined)) {
        names.add(name);
        changed = true;
      }
    }
  }
  return names;
}

/**
 * What the file's names do, to a fixed point: which unmount (first, on their own), which end a test in
 * full, and which settle (end with an awaited settle call, nothing opening or unmounting after it). A
 * name bound more than once in the file neither ends a test nor settles.
 */
function settlers(scan: Scan): Settlers {
  const { functions } = scan;
  const imported = [...scan.imports];
  const named = (exported: string) =>
    imported.filter(([, name]) => name === exported).map(([local]) => local);
  const teardown = new Set(named('afterSheetTest'));
  const known: Settlers = {
    unmount: unmounts(scan, teardown),
    teardown,
    settle: new Set([...named('afterSheetTest'), ...named('focusReturned'), ...named('sheetsClosed')]),
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, [body]] of functions) {
      if (body === undefined || !boundOnce(scan, name)) continue;
      const marks = marksOf(scan, known, { code: body, from: -1, steps: stepsOf(body) });
      if (!known.teardown.has(name) && endsInFull(marks)) {
        known.teardown.add(name);
        changed = true;
      }
      if (!known.settle.has(name) && settlesAtEnd(marks)) {
        known.settle.add(name);
        changed = true;
      }
    }
  }
  return known;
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

/** Whether `name` is bound once in the file, to one function of its own: then it stands for that function. */
function boundOnce(scan: Scan, name: string): boolean {
  return scan.bindings.get(name) === 1 && scan.functions.get(name)?.length === 1;
}

/** Everything about one parsed file that the walk reads. */
function scanOf(file: Parsed): Scan {
  const values = ownDeclarations(file);
  const bindings = bindingCounts(file);
  const vitest = vitestNames(file, values, bindings);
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
    bindings,
    vitest,
    apis: apiNames(values, vitest),
    openers: openingValues(names),
  };
}

interface Block {
  title: string;
  line: number;
  /** Signs that its own code opens something (the file's: only in its tests and before hooks). */
  signs: { at: number; text: string }[];
  /** Its afterEach and aroundEach arguments, and its before hooks' (an around hook's too). */
  after: Node[];
  aroundEach: Node[];
  before: Node[];
  /** Where its first test starts; undefined when it has no tests of its own. */
  firstTest: number | undefined;
  children: Block[];
  /** The file's functions walked as part of it, each → whether its hooks counted. */
  followed: Map<Node, boolean>;
  /** A describe whose body is not in this file (`describe('t', importedSuite)`): nothing of it was read. */
  unread: boolean;
}

function newBlock(title: string, line: number): Block {
  return {
    title,
    line,
    signs: [],
    after: [],
    aroundEach: [],
    before: [],
    firstTest: undefined,
    children: [],
    followed: new Map(),
    unread: false,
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
  // `test.beforeEach(…)` is a hook, not a test.
  if (!isCallExpression(node) || testHook(apis, node.expression) !== undefined) return undefined;
  const kind = apiKind(apis, node.expression);
  const { arguments: args } = node;
  const inline = args.findLast((argument) => isArrowFunction(argument) || isFunctionExpression(argument));
  const body = inline ?? (args.length >= 2 ? args.at(-1) : undefined);
  if (kind === undefined || body === undefined) return undefined;
  const [first] = args;
  return { kind, title: stringValue(first) ?? (first === undefined ? '' : textOf(file, first)), body };
}

/** The hook a callee names as a member of a test (`test.beforeEach`, `sheetTest.afterEach`), if it does. */
function testHook(apis: ReadonlyMap<string, string>, callee: Node): string | undefined {
  const named = isPropertyAccessExpression(callee) && HOOKS.has(callee.name.text);
  return named && apiKind(apis, callee.expression) !== undefined ? callee.name.text : undefined;
}

/**
 * A hook call, under any of the file's names for vitest's hooks or as a member of a test: which hook,
 * and what it runs.
 */
function hookOf(node: Node, scan: Scan): { name: string; argument: Node } | undefined {
  if (!isCallExpression(node)) return undefined;
  const name = scan.vitest.get(referenceName(node.expression) ?? '') ?? testHook(scan.apis, node.expression);
  const [argument] = node.arguments;
  return name === undefined || !HOOKS.has(name) || argument === undefined ? undefined : { name, argument };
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
 * Their afterEach hooks count only when the use is a direct statement of the block's own body, and
 * only when the name is bound once in the file; their before hooks count wherever they are used.
 */
function follow(scan: Scan, name: string, place: Place, direct: boolean): void {
  const bodies = scan.functions.get(name) ?? [];
  const hooksCount = direct && boundOnce(scan, name);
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
  const { body } = describe;
  if (isIdentifier(body)) follow(scan, body.text, inner, true);
  else for (const statement of statementsOf(body)) visit(scan, statement.node, inner, statement.direct);
  // A body by reference to no function of the file's, or built by a call, may hold anything.
  const read = isFunction(body) || (isIdentifier(body) && scan.functions.has(body.text));
  child.unread = !read && child.firstTest === undefined && child.children.length === 0;
}

/**
 * Notes what `node` itself is in `place`'s block: a test, a hook, a sign. An afterEach belongs to the
 * block only when `direct`; a before hook, which may open something, wherever it is written. Gives
 * the place its children are in: a test or a before hook makes signs count.
 */
function note(scan: Scan, node: Node, place: Place, what: { isTest: boolean; direct: boolean }): Place {
  const { block } = place;
  const at = node.getStart(scan.file.tree);
  if (what.isTest && (block.firstTest === undefined || at < block.firstTest)) block.firstTest = at;
  const hook = hookOf(node, scan);
  if (hook?.name === AFTER && what.direct) block.after.push(hook.argument);
  if (hook?.name === AROUND && what.direct) block.aroundEach.push(hook.argument);
  if (hook !== undefined && BEFORE.has(hook.name)) block.before.push(hook.argument);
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

/** What a block takes from the blocks around it. */
interface Around {
  /**
   * What the blocks around it do after each of its tests, in the order Vitest runs it (its default
   * `sequence.hooks: 'stack'`): their afterEach hooks, inner block first, each block's last registered
   * first; then the code after `await run()` in their aroundEach hooks, inner to outer.
   */
  after: readonly Mark[];
  around: readonly Mark[];
  /** The first sign of a before hook around it, which runs before each of its tests too. */
  inherited: string | undefined;
  /** The first sign that a block around it (or the file) opens something. */
  opening: string | undefined;
}

/** What a describe whose body is not in this file is reported as. */
const UNREAD = 'its body is not in this file';

/** The findings for one parsed file. */
function judge(file: Parsed): UnsettledBlock[] {
  const scan = scanOf(file);
  const known = settlers(scan);
  const root = newBlock('(file)', 1);
  const top: Place = { block: root, counts: false, through: new Set() };
  for (const statement of statementsOf(file.tree)) visit(scan, statement.node, top, statement.direct);
  const found = new Map<string, UnsettledBlock>();
  // A function of describes used by two blocks gives the same block twice: report it once.
  const add = (finding: UnsettledBlock): void => {
    found.set(`${finding.line}:${finding.title}`, finding);
  };
  const beforeSign = (block: Block): string | undefined =>
    block.before.map((hook) => firstSign(scan, hook, scan.openers)).find((sign) => sign !== undefined);
  const report = (block: Block, around: Around): void => {
    // This block's hooks run before those of the blocks around it, its last registered first.
    const after = [
      ...block.after.toReversed().flatMap((hook) => afterMarks(scan, known, hook)),
      ...around.after,
    ];
    const wrap = [
      ...block.aroundEach.toReversed().flatMap((hook) => aroundMarks(scan, known, hook)),
      ...around.around,
    ];
    const settled = endsInFull([...after, ...wrap]);
    const inherited = around.inherited ?? beforeSign(block);
    const opens = block.signs.toSorted((a, b) => a.at - b.at)[0]?.text ?? inherited;
    const opening = around.opening ?? opens;
    if (!settled && block.firstTest !== undefined && opens !== undefined) {
      const line = block === root ? lineAt(file.text, block.firstTest) : block.line;
      add({ line, title: block.title, opens });
    }
    if (!settled && block.unread && opening !== undefined) {
      add({ line: block.line, title: block.title, opens: UNREAD });
    }
    for (const child of block.children) report(child, { after, around: wrap, inherited, opening });
  };
  report(root, { after: [], around: [], inherited: undefined, opening: undefined });
  return [...found.values()].toSorted((a, b) => a.line - b.line);
}

/**
 * The findings for each of `files` (path → source; a path as the web app's test project sees it,
 * e.g. `/apps/web/src/…/x.test.tsx`), read by one run of TypeScript's parser. A file that does not
 * parse is a finding of its own, "(unreadable)", at the parser's first error.
 */
export function findUnsettledSheetTestsInFiles(
  files: Readonly<Record<string, string>>,
): Record<string, UnsettledBlock[]> {
  return readFiles(files, (read) =>
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => {
        const result = read(path);
        if (result.error !== undefined) {
          return [
            path,
            [{ line: lineAt(text, result.error.pos), title: '(unreadable)', opens: result.error.message }],
          ];
        }
        return [path, judge(result.file)];
      }),
    ),
  );
}

/** The findings for one test file's source (`path` as the test project sees it). */
export function findUnsettledSheetTests(source: string, path = '/fixture.test.tsx'): UnsettledBlock[] {
  return findUnsettledSheetTestsInFiles({ [path]: source })[path] ?? [];
}
