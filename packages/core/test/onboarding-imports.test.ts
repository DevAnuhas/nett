/**
 * The browser runs onboarding before sign-up (D-181, D-194), so `onboarding.ts` must load there: its
 * runtime imports may reach only money.ts and planning/*, never the catalog's values or the parser
 * registry (which pulls in xlsx). This walks the import graph from the source, so a new import that
 * would drag the registry into the browser fails here, not in a bundle size report.
 *
 * Type-only imports are written `import type` / `export type` in this codebase (verbatimModuleSyntax)
 * and are erased; every other import or re-export counts as runtime, an inline `type` specifier
 * included, since TypeScript keeps `import { type A } from 'x'` as `import {} from 'x'`.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads source files to walk their imports
import { readFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = decodeURIComponent(new URL('../src/', import.meta.url).pathname);

/** A static import, re-export or side-effect import at the start of a line, and what it names. */
const STATEMENT =
  /^[ \t]*(?<keyword>import|export)\s+(?<type>type\s+)?(?:[^'";]*?\s+from\s+)?['"](?<specifier>[^'"]+)['"]/gmu;
const DYNAMIC_IMPORT = /\bimport\s*\(/u;

/** The specifiers of a source's runtime imports. Throws on a dynamic import, which this cannot follow. */
function runtimeImports(source: string): string[] {
  if (DYNAMIC_IMPORT.test(source)) throw new Error('a dynamic import() cannot be followed');
  return [...source.matchAll(STATEMENT)].flatMap((match) => {
    const { type, specifier } = match.groups ?? {};
    return type === undefined && specifier !== undefined ? [specifier] : [];
  });
}

/** Every file `entry` loads at runtime, as paths relative to packages/core/src; packages by name. */
async function runtimeGraph(entry: string): Promise<string[]> {
  const seen = new Set<string>();
  const visit = async (file: string): Promise<void> => {
    const key = path.relative(SRC, file);
    if (seen.has(key)) return;
    seen.add(key);
    const specifiers = runtimeImports(await readFile(file, 'utf8'));
    for (const specifier of specifiers.filter((s) => !s.startsWith('.'))) seen.add(`package:${specifier}`);
    await Promise.all(
      specifiers
        .filter((s) => s.startsWith('.'))
        .map(async (s) => visit(path.resolve(path.dirname(file), s))),
    );
  };
  await visit(path.join(SRC, entry));
  return [...seen].toSorted();
}

const ALLOWED = /^(?:onboarding\.ts|money\.ts|planning\/[^/]+\.ts)$/u;

describe('onboarding.ts in the browser', () => {
  it('loads only money.ts and planning/* at runtime', async () => {
    const graph = await runtimeGraph('onboarding.ts');
    expect(graph.filter((file) => !ALLOWED.test(file))).toStrictEqual([]);
  });

  it('never reaches the catalog or the parser registry', async () => {
    const graph = await runtimeGraph('onboarding.ts');
    expect(graph).toContain('onboarding.ts');
    expect(graph).not.toContain('institutions.ts');
    expect(graph).not.toContain('parsers/index.ts');
  });

  it('is walked far enough to tell: the catalog itself reaches the registry and xlsx', async () => {
    const graph = await runtimeGraph('institutions.ts');
    expect(graph).toContain('parsers/index.ts');
    expect(graph).toContain('package:xlsx');
  });
});

describe('runtimeImports', () => {
  it('reads imports, re-exports and side-effect imports, over several lines too', () => {
    const source = [
      "import { a } from './a.ts';",
      'import {',
      '  b,',
      '  c,',
      "} from './b.ts';",
      "import * as d from './d.ts';",
      "import './e.ts';",
      "export * from './f.ts';",
      "export { g } from './g.ts';",
      "import h, { i } from 'package-h';",
    ].join('\n');
    expect(runtimeImports(source)).toStrictEqual([
      './a.ts',
      './b.ts',
      './d.ts',
      './e.ts',
      './f.ts',
      './g.ts',
      'package-h',
    ]);
  });

  it('skips type-only imports and re-exports, and counts an inline type specifier as runtime', () => {
    const source = [
      "import type { A } from './a.ts';",
      "export type { B } from './b.ts';",
      "import { type C } from './c.ts';",
      "import { type D, e } from './d.ts';",
    ].join('\n');
    expect(runtimeImports(source)).toStrictEqual(['./c.ts', './d.ts']);
  });

  it('ignores comments and strings that mention an import', () => {
    const source = [
      '/**',
      " * import { x } from './in-a-doc-comment.ts';",
      ' */',
      "// import { y } from './in-a-line-comment.ts';",
      'const text = "import { z } from \'./in-a-string.ts\'";',
    ].join('\n');
    expect(runtimeImports(source)).toStrictEqual([]);
  });

  it('refuses a dynamic import it cannot follow', () => {
    expect(() => runtimeImports("const m = await import('./late.ts');")).toThrow('dynamic import');
  });
});
