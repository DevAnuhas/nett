/**
 * The raw connection is used only in the `system.ts` modules (ARCHITECTURE.md §7.1): `src/system.ts`
 * and an area's own `src/<area>/system.ts`, plus `db.ts`, which opens every user's transaction. Every
 * other module reaches data through withUser/audited, or passes the pool on to one of those.
 *
 * The check: in every other package source, a name bound to the pool type (`name: Sql`, not
 * `TxSql`) is never used to run a query (`name\`…\``, `name.unsafe(`, `.begin(`, `.reserve(`).
 * A heuristic, kept honest by a sample it must catch.
 */
// Listing and reading the sources needs the file system: tests run in Node.
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const PACKAGES = new URL('../../../', import.meta.url);

/** Every package's TypeScript source, by path from packages/. */
async function sources(): Promise<[string, string][]> {
  const files = await readdir(PACKAGES, { recursive: true });
  const paths = files.filter((f) => /^[^/]+\/src\/.+\.ts$/u.test(f));
  return Promise.all(
    paths.map(async (path) => [path, await readFile(new URL(path, PACKAGES), 'utf8')] as [string, string]),
  );
}

function isAllowed(path: string): boolean {
  return path.endsWith('/system.ts') || path === 'server/src/db.ts';
}

function withoutComments(text: string): string {
  return text.replaceAll(/\/\*[\s\S]*?\*\//gu, '').replaceAll(/^\s*\/\/.*$/gmu, '');
}

/** Queries run on a name bound to the pool, as `path:line: code`. */
function rawPoolQueries(path: string, source: string): string[] {
  const text = withoutComments(source);
  const names = new Set(
    [...text.matchAll(/\b(?<name>\w+)\??:\s*Sql\b(?!\s*\|)/gu)].map((m) => m.groups?.name),
  );
  return [...names].flatMap((name) => {
    const use = new RegExp(
      String.raw`(?<![\w.])(?:\w+\.)?${String(name)}(?:<[^\x60]*?>)?\x60|\b${String(name)}\.(?:unsafe|begin|reserve)\(`,
      'gu',
    );
    return [...text.matchAll(use)].map(
      (m) => `${path}:${String(text.slice(0, m.index).split('\n').length)}: ${m[0]}`,
    );
  });
}

describe('the raw connection', () => {
  it('is used only in the system.ts modules and db.ts', async () => {
    const all = await sources();
    const found = all
      .filter(([path]) => !isAllowed(path))
      .flatMap(([path, text]) => rawPoolQueries(path, text));
    expect(all.length).toBeGreaterThan(100);
    expect(found).toStrictEqual([]);
  });

  it('is caught where it would be used (the check is not vacuous)', () => {
    const sample = [
      'export async function leak(pool: Sql, deps: { sql: Sql }, tx: TxSql) {',
      '  await tx`select 1`;',
      '  await pool`select 1`;',
      '  await deps.sql<{ n: number }[]>`select 2`;',
      '  await pool.unsafe("select 3");',
      '}',
    ].join('\n');
    expect(rawPoolQueries('sample.ts', sample)).toStrictEqual([
      'sample.ts:3: pool`',
      'sample.ts:5: pool.unsafe(',
      'sample.ts:4: deps.sql<{ n: number }[]>`',
    ]);
  });
});
