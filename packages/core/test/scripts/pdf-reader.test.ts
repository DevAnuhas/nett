/**
 * The guard that only the PDF function reaches PDF.js (scripts/ci/pdf-reader.ts, D-135): runtime
 * imports are read (static, side-effect, re-exports, dynamic) and type-only ones left out; they
 * resolve as the repo resolves them; and a root that reaches a forbidden file or package is
 * reported with the chain that gets there, as the web's in-process reader was.
 */
import { describe, expect, it } from 'vitest';
import {
  forbiddenReaches,
  importsOf,
  resolveImport,
  unfollowableImports,
} from '../../../../scripts/lib/import-graph.ts';

const ALIASES = {
  '@/': 'apps/web/src/',
  '@nett/core': 'packages/core/src/index.ts',
  '@nett/core/': 'packages/core/src/',
};

const FORBIDDEN = { files: new Set(['packages/core/src/formats/read-pdf.ts']), packages: ['unpdf'] };

/** A repository as files and their text. */
function repo(files: Record<string, string>): (path: string) => string | null {
  return function read(path: string): string | null {
    return files[path] ?? null;
  };
}

const KNOWN: ReadonlySet<string> = new Set([
  'apps/web/src/lib/b.ts',
  'apps/web/src/lib/dir/index.ts',
  'packages/core/src/index.ts',
]);

function exists(path: string): boolean {
  return KNOWN.has(path);
}

describe('importsOf', () => {
  it('reads every runtime import and leaves type-only ones out', () => {
    const source = [
      "import { a } from './a.ts';",
      "import './side-effect.ts';",
      "export { b } from '@/lib/b';",
      "export * from '@nett/core/c.ts';",
      "import type { T } from './types-only.ts';",
      "export type { U } from './more-types.ts';",
      "const lazy = await import('unpdf');",
    ].join('\n');
    expect(importsOf(source).toSorted()).toStrictEqual(
      ['./a.ts', './side-effect.ts', '@/lib/b', '@nett/core/c.ts', 'unpdf'].toSorted(),
    );
  });
});

describe('importsOf, lazily', () => {
  it('reads a dynamic import written as a plain template literal, or with options', () => {
    const source = [
      'const one = await import(`unpdf`);',
      "const two = await import('pdfjs-dist', { with: { type: 'json' } });",
      'const three = await import(`./pdf.ts`);',
      // A template that builds its path can't be followed: never guessed (unfollowableImports reports it).
      `const four = await import(\`./\${name}.ts\`);`,
    ].join('\n');
    expect(importsOf(source).toSorted()).toStrictEqual(['./pdf.ts', 'pdfjs-dist', 'unpdf']);
  });

  it('reads a quoted path with a $ in it, and a template with a $ that starts nothing', () => {
    const source = [
      "const a = await import('./a$b.ts');",
      'const c = await import("./c$d.ts");',
      'const e = await import(`./e$f.ts`);',
    ].join('\n');
    expect(importsOf(source).toSorted()).toStrictEqual(['./a$b.ts', './c$d.ts', './e$f.ts']);
  });

  it('reads an import with a comment before its path, as the formatter keeps it', () => {
    const source = [
      "import /* side effects */ './a.ts';",
      "export { b } from /* re-exported */ './b.ts';",
      "const c = await import(/* lazily */ './c.ts');",
    ].join('\n');
    expect(importsOf(source).toSorted()).toStrictEqual(['./a.ts', './b.ts', './c.ts']);
  });
});

describe('unfollowableImports', () => {
  it('reports every dynamic import whose path is not one literal, as written', () => {
    const source = [
      "const b = await import('./b' + suffix);",
      `const c = await import(\`./\${name}.ts\`);`,
      'const d = await import(name);',
      // Code inside a template's ${}, not text.
      `const e = \`\${await import(name)}\`;`,
      // A quote inside a pattern opens no string.
      "const quote = /'/u; const f = await import(name);",
    ].join('\n');
    expect(unfollowableImports(source)).toStrictEqual([
      "import('./b' + suffix);",
      `import(\`./\${name}.ts\`);`,
      'import(name);',
      'import(name)}`;',
      'import(name);',
    ]);
  });

  it('reports an import in a ternary followed by an object, which is no method body', () => {
    const source = [
      'load(flag ? import(name) : null, { signal });',
      'const all = [flag ? import(name) : stub, { k: 1 }];',
    ].join('\n');
    expect(unfollowableImports(source)).toStrictEqual([
      'import(name) : null, { signal });',
      'import(name) : stub, { k: 1 }];',
    ]);
  });

  it('reports a source it can’t read to its end, since an import could hide in what follows', () => {
    expect(unfollowableImports('const ok = 1;\nconst t = `open')).toStrictEqual([
      'unreadable: a template opened on line 2 is never closed',
    ]);
  });

  it('leaves alone a method named import, and import( in a comment, a string or a pattern', () => {
    const source = [
      'const loader = { import(file) { return file; } };',
      'class Loader { import(file: string): string { return file; } }',
      'class Private { #import(file) { return file; } run(x) { return this.#import(x); } }',
      'class Static { static async import(file) { return file; } }',
      'const generators = { *import(file) { yield file; }, other: 1 };',
      '// import(name) is not here',
      '/* nor import(name) */',
      "const words = 'call import(name) later';",
      'const words2 = `call import(name) later`;',
      'const pattern = /import(name)/u;',
    ].join('\n');
    expect(unfollowableImports(source)).toStrictEqual([]);
  });

  it('leaves literal imports, a method named import, import.meta and prose alone', () => {
    const source = [
      "const a = await import('./a.ts', { with: { type: 'json' } });",
      'const b = loader.import(name);',
      'const c = import.meta.url;',
      '// The reconciled import (its own id and status) answers.',
    ].join('\n');
    expect(unfollowableImports(source)).toStrictEqual([]);
  });

  it('follows a core file’s lazy import of the reader', () => {
    const read = repo({
      'supabase/functions/app/index.ts': "import { x } from '@nett/core/formats/lazy.ts';",
      'packages/core/src/formats/lazy.ts': 'export const x = async () => import(`./read-pdf.ts`);',
      'packages/core/src/formats/read-pdf.ts': '',
    });
    expect(
      forbiddenReaches(['supabase/functions/app/index.ts'], { aliases: ALIASES, read, forbidden: FORBIDDEN }),
    ).toStrictEqual([
      {
        root: 'supabase/functions/app/index.ts',
        chain: [
          'supabase/functions/app/index.ts',
          'packages/core/src/formats/lazy.ts',
          'packages/core/src/formats/read-pdf.ts',
        ],
        unfollowable: null,
      },
    ]);
  });
});

describe('resolveImport', () => {
  it('resolves relative paths, aliases and packages the way the repo does', () => {
    const ctx = { aliases: ALIASES, exists };
    expect([
      resolveImport('./b', 'apps/web/src/lib/a.ts', ctx),
      resolveImport('@/lib/dir', 'apps/web/src/app/page.tsx', ctx),
      resolveImport('@nett/core', 'apps/web/src/lib/a.ts', ctx),
      resolveImport('next/server', 'apps/web/src/lib/a.ts', ctx),
      resolveImport('./gone', 'apps/web/src/lib/a.ts', ctx),
    ]).toStrictEqual([
      { kind: 'file', path: 'apps/web/src/lib/b.ts' },
      { kind: 'file', path: 'apps/web/src/lib/dir/index.ts' },
      { kind: 'file', path: 'packages/core/src/index.ts' },
      { kind: 'package', name: 'next/server' },
      { kind: 'missing' },
    ]);
  });
});

describe('forbiddenReaches', () => {
  it('reports a web page that reaches the PDF reader, with the chain that gets there', () => {
    const read = repo({
      'apps/web/src/app/page.tsx': "import { submit } from '@/lib/submit';",
      'apps/web/src/lib/submit.ts': "import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';",
      'packages/core/src/formats/read-pdf.ts': "import { readPdfTable } from './pdf.ts';",
    });
    expect(
      forbiddenReaches(['apps/web/src/app/page.tsx'], { aliases: ALIASES, read, forbidden: FORBIDDEN }),
    ).toStrictEqual([
      {
        root: 'apps/web/src/app/page.tsx',
        chain: [
          'apps/web/src/app/page.tsx',
          'apps/web/src/lib/submit.ts',
          'packages/core/src/formats/read-pdf.ts',
        ],
        unfollowable: null,
      },
    ]);
  });

  it('reports a root that imports a forbidden package, even lazily', () => {
    const read = repo({ 'supabase/functions/app/index.ts': "const pdf = await import('unpdf/pdfjs');" });
    expect(
      forbiddenReaches(['supabase/functions/app/index.ts'], { aliases: ALIASES, read, forbidden: FORBIDDEN }),
    ).toStrictEqual([
      {
        root: 'supabase/functions/app/index.ts',
        chain: ['supabase/functions/app/index.ts', 'unpdf/pdfjs'],
        unfollowable: null,
      },
    ]);
  });

  it('reports a root that reaches a dynamic import it can’t follow, which could reach anything', () => {
    const read = repo({
      'apps/web/src/app/page.tsx': "import { load } from '@/lib/load';",
      'apps/web/src/lib/load.ts': "export const load = async (name: string) => import('./' + name);",
    });
    expect(
      forbiddenReaches(['apps/web/src/app/page.tsx'], { aliases: ALIASES, read, forbidden: FORBIDDEN }),
    ).toStrictEqual([
      {
        root: 'apps/web/src/app/page.tsx',
        chain: ['apps/web/src/app/page.tsx', 'apps/web/src/lib/load.ts'],
        unfollowable: "import('./' + name);",
      },
    ]);
  });

  it('passes a root whose only path to the reader is a type-only import', () => {
    const read = repo({
      'apps/web/src/lib/submit.ts': "import type { PdfReadOptions } from '@nett/core/formats/read-pdf.ts';",
      'packages/core/src/formats/read-pdf.ts': '',
    });
    expect(
      forbiddenReaches(['apps/web/src/lib/submit.ts'], { aliases: ALIASES, read, forbidden: FORBIDDEN }),
    ).toStrictEqual([]);
  });
});
