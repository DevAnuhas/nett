/**
 * Reading a test file's TypeScript syntax tree, as the guards over the tests need it: a node's text
 * and string value, the names calls and references are written with, the names a file binds, and
 * what a function body runs as its own statements.
 */
import type { Node, SourceFile } from 'typescript/unstable/ast';
import {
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
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportClause,
  isImportSpecifier,
  isMethodDeclaration,
  isNamespaceImport,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isStringLiteral,
  isTaggedTemplateExpression,
  isThrowStatement,
  isTypeAssertion,
  isVariableDeclaration,
} from 'typescript/unstable/ast/is';

/** A file's text and tree. */
export interface Parsed {
  path: string;
  text: string;
  tree: SourceFile;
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

/** The bare identifier a call chain starts from: `describe.each(x)(…)` → describe; `re.test(…)` → re. */
export function chainRoot(callee: Node): string | undefined {
  if (isIdentifier(callee)) return callee.text;
  if (isPropertyAccessExpression(callee)) return chainRoot(callee.expression);
  if (isCallExpression(callee)) return chainRoot(callee.expression);
  if (isTaggedTemplateExpression(callee)) return chainRoot(callee.tag);
  return undefined;
}

/** Visits `node` and everything under it, in source order. */
export function walk(node: Node, each: (node: Node) => void): void {
  each(node);
  for (const child of childrenOf(node)) walk(child, each);
}

/** Whether `node` is a function: a declaration, an expression or an arrow. */
export function isFunction(node: Node): boolean {
  return isFunctionDeclaration(node) || isFunctionExpression(node) || isArrowFunction(node);
}

/** Whether `node` is a function of values, whose parameters are bindings (not a function type's). */
function hasValueParameters(node: Node): boolean {
  return (
    isFunction(node) ||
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

/**
 * How many times each name is bound in the file, in any scope: functions, classes, variables,
 * parameters, destructured names and imports. A function's overloads and its implementation are one.
 */
export function bindingCounts(file: Parsed): Map<string, number> {
  const counts = new Map<string, number>();
  walk(file.tree, (node) => {
    const name = variableName(node) ?? declaredName(node);
    if (name !== undefined) counts.set(name, (counts.get(name) ?? 0) + 1);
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
 * whether it waits for the call.
 */
export function stepsOf(body: Node): { name: string; awaited: boolean }[] {
  return statementsOf(body).flatMap((statement) => {
    if (!statement.direct) return [];
    const call = isAwaitExpression(statement.node) ? statement.node.expression : statement.node;
    const name = isCallExpression(call) ? referenceName(call.expression) : undefined;
    return name === undefined ? [] : [{ name, awaited: statement.awaited }];
  });
}
