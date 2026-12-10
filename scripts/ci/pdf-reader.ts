/**
 * Fails when PDF.js could run anywhere but the PDF function (docs/learned-formats.md §7.1, D-135):
 * no web source and no other Edge Function may reach `read-pdf.ts`, `pdf.ts`, `unpdf` or
 * `pdfjs-dist` at runtime. A hostile PDF parsed in the web server or a shared function would hold
 * a process other people's requests use. A dynamic import whose path is not one literal could load
 * anything, so it fails too. The bundle script checks the functions' bundles as well.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { edgeFunctions, PDF_FUNCTION } from '../lib/functions.ts';
import { forbiddenReaches } from '../lib/import-graph.ts';
import type { Aliases } from '../lib/import-graph.ts';
import { parseJsonc } from '../lib/jsonc.ts';

const ROOT = new URL('../../', import.meta.url);

export const ALIASES: Aliases = {
  '@/': 'apps/web/src/',
  ...Object.fromEntries(
    ['core', 'server', 'mcp', 'app-api'].flatMap((name) => [
      [`@nett/${name}`, `packages/${name}/src/index.ts`],
      [`@nett/${name}/`, `packages/${name}/src/`],
    ]),
  ),
};

const FORBIDDEN = {
  files: new Set(['packages/core/src/formats/read-pdf.ts', 'packages/core/src/formats/pdf.ts']),
  packages: ['unpdf', 'pdfjs-dist'],
};

const cache = new Map<string, string | null>();

function read(path: string): string | null {
  if (!cache.has(path)) {
    let text: string | null = null;
    try {
      // oxlint-disable-next-line node/no-sync -- a CLI walking files once; the graph is read in order
      text = readFileSync(new URL(path, ROOT), 'utf8');
    } catch {
      text = null;
    }
    cache.set(path, text);
  }
  return cache.get(path) ?? null;
}

/** The web's runtime sources: every .ts and .tsx under apps/web/src but its tests. */
function webSources(): string[] {
  // oxlint-disable-next-line node/no-sync -- see above
  return readdirSync(new URL('apps/web/src/', ROOT), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/u.test(f) && !/\.test\.tsx?$/u.test(f))
    .map((f) => `apps/web/src/${f.replaceAll('\\', '/')}`)
    .toSorted();
}

function functionRoots(): string[] {
  const config = parseJsonc(read('supabase/config.jsonc') ?? '{}');
  return edgeFunctions(config)
    .filter((f) => f.name !== PDF_FUNCTION)
    .map((f) => `supabase/functions/${f.name}/index.ts`);
}

const reaches = forbiddenReaches([...webSources(), ...functionRoots()], {
  aliases: ALIASES,
  read,
  forbidden: FORBIDDEN,
});
for (const { chain, unfollowable } of reaches) {
  process.stderr.write(
    unfollowable === null
      ? `PDF.js reachable outside ${PDF_FUNCTION}: ${chain.join(' → ')}\n`
      : `the guard can't follow this (write a dynamic import's path as one literal, close what's open): ${chain.join(' → ')}: ${unfollowable}\n`,
  );
}
if (reaches.length > 0) {
  process.exitCode = 1;
} else {
  process.stdout.write(`only ${PDF_FUNCTION} reaches PDF.js: not the web, not another function\n`);
}
