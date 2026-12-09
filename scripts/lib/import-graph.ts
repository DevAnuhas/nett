/**
 * Who can reach what at runtime (scripts/ci/pdf-reader.ts): a file's runtime imports, resolved the
 * way the repo resolves them (relative paths, the web's `@/` alias and the `@nett/*` packages),
 * followed from a set of roots. Type-only imports are left out: they leave nothing at runtime. A
 * small scanner rather than a bundler, so the guard runs the same in Node and bun; it reads more
 * than it must (a comment that looks like an import is followed too), never less. Pure: files are
 * read through `read`.
 */

/** `import … from 'x'`, `import 'x'`, `export … from 'x'`, but not `import type` or `export type`. */
const STATIC = /(?:^|[\s;])(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s*)?['"](?<path>[^'"\n]+)['"]/gu;
/**
 * `import('x')`, `` import(`x`) `` (a template with no `${`), and either with options after it
 * (`import('x', { with: … })`). A template that builds its path can't be followed and is left out.
 */
const DYNAMIC = /\bimport\(\s*(?<quote>['"`])(?<path>(?:(?!\k<quote>)[^\n$])+)\k<quote>\s*[,)]/gu;

/** The specifiers a source file imports at runtime. */
export function importsOf(source: string): string[] {
  return [...source.matchAll(STATIC), ...source.matchAll(DYNAMIC)].flatMap((m) =>
    m.groups?.path === undefined ? [] : [m.groups.path],
  );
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

/** One way a root reaches something forbidden: the chain of files, the forbidden thing last. */
export interface Reach {
  root: string;
  chain: string[];
}

function forbiddenPackage(name: string, packages: readonly string[]): boolean {
  return packages.some((p) => name === p || name.startsWith(`${p}/`));
}

/**
 * Every root that reaches a forbidden file or package, with the first chain found (breadth first,
 * so the shortest). Each file is read once.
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
    let hit: string[] | null = null;
    for (let i = 0; i < queue.length && hit === null; i += 1) {
      const file = queue[i] ?? '';
      for (const specifier of importsOf(ctx.read(file) ?? '')) {
        const target = resolveImport(specifier, file, { aliases: ctx.aliases, exists });
        const chainTo = (end: string): string[] => {
          const chain = [end];
          for (let at: string | null = file; at !== null; at = seen.get(at) ?? null) chain.unshift(at);
          return chain;
        };
        if (target.kind === 'package' && forbiddenPackage(target.name, ctx.forbidden.packages)) {
          hit = chainTo(target.name);
          break;
        }
        if (target.kind !== 'file' || seen.has(target.path)) continue;
        seen.set(target.path, file);
        if (ctx.forbidden.files.has(target.path)) {
          hit = chainTo(target.path);
          break;
        }
        queue.push(target.path);
      }
    }
    if (hit !== null) reaches.push({ root, chain: hit });
  }
  return reaches;
}
