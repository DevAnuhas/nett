/**
 * Who can reach what at runtime (scripts/ci/pdf-reader.ts): a file's runtime imports, resolved the
 * way the repo resolves them (relative paths, the web's `@/` alias and the `@nett/*` packages),
 * followed from a set of roots. Type-only imports are left out: they leave nothing at runtime. A
 * dynamic import whose path is not one literal can't be followed, so it is reported, never
 * skipped. A small scanner rather than a bundler, so the guard runs the same in Node and bun.
 * Comments are left out (js-source.ts), so a comment before a path is read past; a string that
 * looks like an import is still followed, so it reads more than it must, never less. Pure: files
 * are read through `read`.
 */
import { readJsSource } from './js-source.ts';

/** `import … from 'x'`, `import 'x'`, `export … from 'x'`, but not `import type` or `export type`. */
const STATIC = /(?:^|[\s;])(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s*)?['"](?<path>[^'"\n]+)['"]/gu;
/**
 * Every dynamic import as it opens: `import(`, as the formatter writes it (`bun run fmt:check` holds
 * every source to that), so prose like "the import (its id)" is no import. Not a call of a method
 * named import (`loader.import(`, `this.#import(`).
 */
const ANY_DYNAMIC = /(?<![\w$.#])import\(/gu;
/**
 * A dynamic import of one literal path: `import('x')`, `import("x")` or `` import(`x`) `` (a
 * template with no `${`; a `$` in a quoted path is just a character), with options after it or not
 * (`import('x', { with: … })`).
 */
const DYNAMIC =
  /(?<![\w$.#])import\(\s*(?:'(?<single>[^'\n]+)'|"(?<double>[^"\n]+)"|`(?<template>(?:(?!\$\{)[^`\n])+)`)\s*[,)]/gu;

/** The specifiers a source file imports at runtime (unfollowableImports lists what this can't read). */
export function importsOf(source: string): string[] {
  const { code } = readJsSource(source);
  const statics = [...code.matchAll(STATIC)].map((m) => m.groups?.path);
  const dynamics = [...code.matchAll(DYNAMIC)].map(
    (m) => m.groups?.single ?? m.groups?.double ?? m.groups?.template,
  );
  return [...statics, ...dynamics].filter((path): path is string => path !== undefined);
}

/** After a method's parameters: its body, or a return type and then its body. */
const METHOD_BODY = /^\s*(?:\{|:\s*[\w$][\w$<>[\]|&.,\s]*\{)/u;
/**
 * What may stand right before a method's name: a member list's `{`, `,` or `;`, the `}` of the
 * member before it, or a generator's `*`. Never `?`, `:`, `(`, `=` or `[`, where an expression goes.
 */
const BEFORE_METHOD = new Set(['{', ',', ';', '}', '*']);
/** The words that may stand right before a method's name: a member's modifiers (never `await`). */
const METHOD_MODIFIERS = new Set([
  'static',
  'async',
  'get',
  'set',
  'public',
  'private',
  'protected',
  'override',
]);

/** Whether `import` at `at` stands where a method's name can. */
function inMethodPosition(code: string, at: number): boolean {
  const before = code.slice(0, at).trimEnd();
  if (BEFORE_METHOD.has(before.at(-1) ?? '')) return true;
  return METHOD_MODIFIERS.has(/[\w$]+$/u.exec(before)?.[0] ?? '');
}

/**
 * Whether the `import(` whose `(` is at `open` has a method's body after its `)`: with
 * inMethodPosition, a method named import (`{ import(f) {…} }`, `import(f: string): string {…}`)
 * rather than a call (`flag ? import(name) : null, { signal }`).
 */
function hasMethodBody(code: string, open: number, quoted: (index: number) => boolean): boolean {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (quoted(i)) continue;
    if (code[i] === '(') depth += 1;
    if (code[i] === ')') depth -= 1;
    if (depth === 0) {
      const lineEnd = code.indexOf('\n', i + 1);
      return METHOD_BODY.test(code.slice(i + 1, lineEnd === -1 ? code.length : lineEnd));
    }
  }
  return false;
}

/**
 * What the guard can't follow in a source, so it must fail rather than skip it: first, when the
 * source can't be read to its end (js-source.ts), why (`unreadable: …`), since an import could
 * hide in the rest; then each dynamic import whose path is not one literal (`import(name)`,
 * `import('./a' + b)`, a template with `${`), from `import` to the end of its line. Not `import(`
 * in a comment, a string or a pattern, nor a method named import.
 */
export function unfollowableImports(source: string): string[] {
  const { code, quoted, unreadable } = readJsSource(source);
  const literal = new Set([...code.matchAll(DYNAMIC)].map((m) => m.index));
  const imports = [...code.matchAll(ANY_DYNAMIC)]
    .filter((m) => !literal.has(m.index) && !quoted(m.index))
    .filter(
      (m) => !(inMethodPosition(code, m.index) && hasMethodBody(code, m.index + 'import'.length, quoted)),
    )
    .map((m) => (source.slice(m.index).split('\n')[0] ?? '').trim());
  return [...(unreadable === null ? [] : [`unreadable: ${unreadable}`]), ...imports];
}

/** Where a specifier prefix points, relative to the repo root (`@nett/core/` → `packages/core/src/`). */
export type Aliases = Readonly<Record<string, string>>;

const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'] as const;

function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') out.pop();
    else if (part !== '.' && part !== '') out.push(part);
  }
  return out.join('/');
}

function dirOf(path: string): string {
  return path.split('/').slice(0, -1).join('/');
}

export type Resolved =
  | { kind: 'file'; path: string }
  | { kind: 'package'; name: string }
  | { kind: 'missing' };

/** A specifier from `from`: a repo file, an installed package, or a repo path that isn't there. */
export function resolveImport(
  specifier: string,
  from: string,
  ctx: { aliases: Aliases; exists: (path: string) => boolean },
): Resolved {
  const [alias] = Object.entries(ctx.aliases)
    .filter(([prefix]) => specifier === prefix || (prefix.endsWith('/') && specifier.startsWith(prefix)))
    .toSorted(([a], [b]) => b.length - a.length);
  let base: string | null = null;
  if (specifier.startsWith('.')) base = normalize(`${dirOf(from)}/${specifier}`);
  else if (alias !== undefined) base = normalize(alias[1] + specifier.slice(alias[0].length));
  if (base === null) return { kind: 'package', name: specifier };
  const found = EXTENSIONS.map((ext) => base + ext).find((path) => ctx.exists(path));
  return found === undefined ? { kind: 'missing' } : { kind: 'file', path: found };
}

export interface Forbidden {
  /** Repo files no root may reach. */
  files: ReadonlySet<string>;
  /** Packages no root may import (the name, or a path inside it). */
  packages: readonly string[];
}

/**
 * One way a root reaches something forbidden: the chain of files, the forbidden thing last. Or one
 * way it may: the chain to a file with a dynamic import the guard can't follow, and that import.
 */
export interface Reach {
  root: string;
  chain: string[];
  /** The import that can't be followed, as written; null when the chain ends at what is forbidden. */
  unfollowable: string | null;
}

function forbiddenPackage(name: string, packages: readonly string[]): boolean {
  return packages.some((p) => name === p || name.startsWith(`${p}/`));
}

/**
 * Every root that reaches a forbidden file or package, or a dynamic import it can't follow, with
 * the first chain found (breadth first, so the shortest). Each file is read once.
 */
export function forbiddenReaches(
  roots: readonly string[],
  ctx: { aliases: Aliases; read: (path: string) => string | null; forbidden: Forbidden },
): Reach[] {
  const exists = (path: string): boolean => ctx.read(path) !== null;
  const reaches: Reach[] = [];
  for (const root of roots) {
    const seen = new Map<string, string | null>([[root, null]]);
    const queue = [root];
    let hit: Reach | null = null;
    for (let i = 0; i < queue.length && hit === null; i += 1) {
      const file = queue[i] ?? '';
      const source = ctx.read(file) ?? '';
      const chainTo = (end: string | null): string[] => {
        const chain = end === null ? [] : [end];
        for (let at: string | null = file; at !== null; at = seen.get(at) ?? null) chain.unshift(at);
        return chain;
      };
      const [unfollowable] = unfollowableImports(source);
      if (unfollowable !== undefined) {
        hit = { root, chain: chainTo(null), unfollowable };
        break;
      }
      for (const specifier of importsOf(source)) {
        const target = resolveImport(specifier, file, { aliases: ctx.aliases, exists });
        if (target.kind === 'package' && forbiddenPackage(target.name, ctx.forbidden.packages)) {
          hit = { root, chain: chainTo(target.name), unfollowable: null };
          break;
        }
        if (target.kind !== 'file' || seen.has(target.path)) continue;
        seen.set(target.path, file);
        if (ctx.forbidden.files.has(target.path)) {
          hit = { root, chain: chainTo(target.path), unfollowable: null };
          break;
        }
        queue.push(target.path);
      }
    }
    if (hit !== null) reaches.push(hit);
  }
  return reaches;
}
