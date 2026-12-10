/**
 * Reading test files' TypeScript syntax trees, as the guards over the tests need them: parsing a
 * batch of files with TypeScript's own parser, a node's text and string value, the names calls and
 * references are written with, the names a file imports and binds, and what a function body runs as
 * its own statements.
 *
 * It imports `typescript/unstable/*`, so `typescript` stays pinned to an exact version (DECISIONS).
 */
import type { Node, SourceFile } from 'typescript/unstable/ast';
import {
  isArrayLiteralExpression,
  isBinaryExpression,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportClause,
  isImportDeclaration,
  isImportSpecifier,
  isMethodDeclaration,
  isNamedImports,
  isNamespaceImport,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isThrowStatement,
  isTypeAssertion,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/unstable/ast/is';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { API } from 'typescript/unstable/sync';

/** A file's text and tree. */
export interface Parsed {
  path: string;
  text: string;
  tree: SourceFile;
}

/** A file as the parser read it: its tree, or the first syntax error in it (where, and what). */
export type ReadFile =
  | { file: Parsed; error: undefined }
  | { file: undefined; error: { pos: number; message: string } };

/** Where the parser's virtual project lives, and its config. */
const VIRTUAL_ROOT = '/guard';
const TSCONFIG = `${VIRTUAL_ROOT}/tsconfig.json`;

/** A file's path (e.g. `/apps/web/src/…/x.test.tsx`) in the virtual project. */
function virtualPath(path: string): string {
  return `${VIRTUAL_ROOT}/${path.replace(/^\/+/u, '')}`;
}

/**
 * Reads `files` (path → source) with TypeScript's own parser, which 7.x runs in its native compiler:
 * one process and a virtual file system for the whole batch. `onRead` gets each file as read, by
 * its path, while the parser is open; it is closed however `onRead` ends.
 */
export function readFiles<T>(
  files: Readonly<Record<string, string>>,
  onRead: (read: (path: string) => ReadFile) => T,
): T {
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
    const [project] = api.updateSnapshot({ openProjects: [TSCONFIG] }).getProjects();
    if (project === undefined) throw new Error('TypeScript opened no project for the files');
    const result = onRead((path) => {
      const text = files[path];
      const tree = text === undefined ? undefined : project.program.getSourceFile(virtualPath(path));
      if (text === undefined || tree === undefined) {
        return { file: undefined, error: { pos: 0, message: 'TypeScript did not read it' } };
      }
      const [broken] = project.program.getSyntacticDiagnostics(virtualPath(path));
      if (broken !== undefined) return { file: undefined, error: { pos: broken.pos, message: broken.text } };
      return { file: { path, text, tree }, error: undefined };
    });
    api.close();
    return result;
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

/** The text of `node` in its file. */
export function textOf(file: Parsed, node: Node): string {
  return file.text.slice(node.getStart(file.tree), node.end);
}

/** A string literal's value, or undefined for anything else. */
export function stringValue(node: Node | undefined): string | undefined {
  if (node !== undefined && (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return undefined;
}

/** `node` without the parentheses, casts and non-null marks around it: `(('x' as const))!` → 'x'. */
export function unwrap(node: Node): Node {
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
export function childrenOf(node: Node): Node[] {
  const list: Node[] = [];
  node.forEachChild((child) => {
    list.push(child);
  });
  return list;
}

/** The name a call is made by: `f(…)` → f, `a.b.f(…)` and `a['f'](…)` → f. */
export function calleeName(callee: Node): string | undefined {
  if (isIdentifier(callee)) return callee.text;
  if (isPropertyAccessExpression(callee)) return callee.name.text;
  if (isElementAccessExpression(callee)) return stringValue(callee.argumentExpression);
  return undefined;
}

/** The name a reference is written with: `f` → f; `ns.f` and `ns['f']` → ns.f; else undefined. */
export function referenceName(node: Node): string | undefined {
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

/** Visits `node` and everything under it, in source order. */
export function walk(node: Node, each: (node: Node) => void): void {
  each(node);
  for (const child of childrenOf(node)) walk(child, each);
}

/**
 * The names a file imports from the modules `from` accepts, as each is written → the name it
 * exports: `{ a, b as bee }` gives a → a and bee → b; `* as ns` gives ns.m → m for each of `members`.
 */
export function importedNames(
  file: Parsed,
  from: (specifier: string) => boolean,
  members: readonly string[],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of file.tree.statements) {
    if (!isImportDeclaration(statement)) continue;
    const specifier = stringValue(statement.moduleSpecifier);
    const bindings = statement.importClause?.namedBindings;
    if (specifier === undefined || bindings === undefined || !from(specifier)) continue;
    if (isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.set(element.name.text, (element.propertyName ?? element.name).text);
      }
    }
    if (isNamespaceImport(bindings)) {
      for (const member of members) names.set(`${bindings.name.text}.${member}`, member);
    }
  }
  return names;
}

/** The last call under `node` (itself included, in source order) made by one of `names` (`f`, `ns.f`). */
export function lastCall(node: Node, names: ReadonlySet<string>): Node | undefined {
  const calls: Node[] = [];
  walk(node, (inner) => {
    if (isCallExpression(inner) && names.has(referenceName(inner.expression) ?? '')) calls.push(inner);
  });
  return calls.at(-1);
}

/** Whether `node` is a function: a declaration, an expression or an arrow. */
export function isFunction(node: Node): boolean {
  return isFunctionDeclaration(node) || isFunctionExpression(node) || isArrowFunction(node);
}

/**
 * Whether `node` is a function of values with a body, whose parameters are bindings (not a function
 * type's, and not an overload signature's).
 */
function hasValueParameters(node: Node): boolean {
  if (isFunctionDeclaration(node)) return node.body !== undefined;
  return (
    isFunctionExpression(node) ||
    isArrowFunction(node) ||
    isMethodDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  );
}

/** The name `node` binds as a variable, a parameter or a destructured name, if it does. */
function variableName(node: Node): string | undefined {
  const named =
    isVariableDeclaration(node) ||
    isBindingElement(node) ||
    (isParameterDeclaration(node) && hasValueParameters(node.parent));
  return named && node.name !== undefined && isIdentifier(node.name) ? node.name.text : undefined;
}

/** The name `node` binds as a declaration or an import, if it does (a function's overloads bind none). */
function declaredName(node: Node): string | undefined {
  if (isFunctionDeclaration(node)) return node.body === undefined ? undefined : node.name?.text;
  if (isClassDeclaration(node) || isImportClause(node)) return node.name?.text;
  if (isImportSpecifier(node) || isNamespaceImport(node)) return node.name.text;
  return undefined;
}

/** The assignment operators: `=` and each compound one (`+=`, `??=`, …). */
const ASSIGNMENTS: ReadonlySet<string> = new Set(
  ['', '+', '-', '*', '/', '%', '**', '<<', '>>', '>>>', '&', '|', '^', '&&', '||', '??'].map(
    (op) => `${op}=`,
  ),
);

/** The names one property of an object pattern assigns: `{ c }`, `{ d: e }`, `{ ...f }`. */
function propertyTargets(property: Node): string[] {
  if (isShorthandPropertyAssignment(property)) {
    return isIdentifier(property.name) ? [property.name.text] : [];
  }
  if (isPropertyAssignment(property)) return assignedNames(property.initializer);
  return isSpreadAssignment(property) ? assignedNames(property.expression) : [];
}

/** The names an assignment's target assigns: `x`, and each name in `[a, b]` or `({ c, d: e })`. */
function assignedNames(target: Node): string[] {
  const bare = unwrap(target);
  if (isIdentifier(bare)) return [bare.text];
  if (isArrayLiteralExpression(bare)) return bare.elements.flatMap((element) => assignedNames(element));
  if (isObjectLiteralExpression(bare)) {
    return bare.properties.flatMap((property) => propertyTargets(property));
  }
  if (isSpreadElement(bare)) return assignedNames(bare.expression);
  // A default in a pattern (`[a = 1] = x`) is an assignment of its own, counted where it is.
  return [];
}

/** The names `node` assigns to, if it is an assignment (`x = …`, `x ??= …`, `[a] = …`, `for (x of …)`). */
function assignmentNames(file: Parsed, node: Node): string[] {
  if (isBinaryExpression(node) && ASSIGNMENTS.has(textOf(file, node.operatorToken))) {
    return assignedNames(node.left);
  }
  if ((isForOfStatement(node) || isForInStatement(node)) && !isVariableDeclarationList(node.initializer)) {
    return assignedNames(node.initializer);
  }
  return [];
}

/**
 * How many times each name is bound or assigned in the file, in any scope: functions, classes,
 * variables, parameters, destructured names, imports, and each assignment to the name after. A
 * function's overloads and its implementation are one.
 */
export function bindingCounts(file: Parsed): Map<string, number> {
  const counts = new Map<string, number>();
  const count = (name: string): void => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  };
  walk(file.tree, (node) => {
    const name = variableName(node) ?? declaredName(node);
    if (name !== undefined) count(name);
    for (const assigned of assignmentNames(file, node)) count(assigned);
  });
  return counts;
}

/** Whether `node` is where a name is declared or a property is named, not a use of it. */
export function isDeclarationName(node: Node): boolean {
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

/** One statement of a body, as the walk reads it. */
export interface Statement {
  /** The statement, or for `f();`, `await f();` and `return f();` the expression it runs. */
  node: Node;
  /**
   * Whether it is one of the body's own statements with nothing before it that may end the body
   * early: where an afterEach belongs to the block, and where a hook's settle call counts.
   */
  direct: boolean;
  /** Whether the body waits for what it runs: `await f();`, `return f();`, an arrow's `() => f()`. */
  awaited: boolean;
}

/**
 * What a body runs: each of its statements. An arrow's expression body is its one statement, awaited
 * (it is returned); a body that is not a function (`withX(() => …)`) has no direct statement.
 */
export function statementsOf(body: Node): Statement[] {
  if (isSourceFile(body)) return ownStatements(body.statements);
  if (isFunctionDeclaration(body) || isFunctionExpression(body) || isArrowFunction(body)) {
    const inner = body.body;
    if (inner === undefined) return [];
    if (isBlock(inner)) return ownStatements(inner.statements);
    return [{ node: inner, direct: true, awaited: true }];
  }
  return [{ node: body, direct: false, awaited: false }];
}

/** A body's statements, in order: none is direct after one that may end the body early. */
function ownStatements(statements: readonly Node[]): Statement[] {
  const read: Statement[] = [];
  let open = true;
  for (const statement of statements) {
    read.push(asStatement(statement, open));
    if (mayExit(statement)) open = false;
  }
  return read;
}

function asStatement(statement: Node, open: boolean): Statement {
  if (isExpressionStatement(statement)) {
    return { node: statement.expression, direct: open, awaited: isAwaitExpression(statement.expression) };
  }
  if (isReturnStatement(statement) && statement.expression !== undefined) {
    return { node: statement.expression, direct: open, awaited: true };
  }
  return { node: statement, direct: false, awaited: false };
}

/** Whether `node` has a function or a class of its own, whose `return` and `throw` end only that. */
function isScopeOfItsOwn(node: Node): boolean {
  return (
    isFunction(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isClassDeclaration(node) ||
    isClassExpression(node)
  );
}

/** Whether `statement` may end the body it is in: a `return` or a `throw` in it, not in a function of its own. */
function mayExit(statement: Node): boolean {
  if (isReturnStatement(statement) || isThrowStatement(statement)) return true;
  if (isScopeOfItsOwn(statement)) return false;
  return childrenOf(statement).some((child) => mayExit(child));
}

/**
 * The named calls (`f(…)`, `ns.f(…)`) a function makes as its direct statements, in order, each with
 * whether it waits for the call, and the call itself.
 */
export function stepsOf(body: Node): { name: string; awaited: boolean; call: Node }[] {
  return statementsOf(body).flatMap((statement) => {
    if (!statement.direct) return [];
    const call = isAwaitExpression(statement.node) ? statement.node.expression : statement.node;
    const name = isCallExpression(call) ? referenceName(call.expression) : undefined;
    return name === undefined ? [] : [{ name, awaited: statement.awaited, call }];
  });
}
