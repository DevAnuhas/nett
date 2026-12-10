/**
 * The raw connection is used only in the `system.ts` modules (ARCHITECTURE.md §7.1): `src/system.ts`
 * and an area's own `src/<area>/system.ts`, plus `db.ts`, which opens every user's transaction. Every
 * other module reaches data through withUser/audited, or passes the pool on to one of those.
 *
 * The check is syntactic, over every package's sources, and kept honest by a sample it must catch.
 * A pool type is `Sql` (db.ts), `postgres.Sql`, `import('…').Sql`, `ReturnType<typeof postgres>`,
 * or an import or type alias of one. Outside the allowed files, none of these runs a query (a tagged
 * template, `.unsafe(`, `.begin(`, `.reserve(`):
 *
 * - a name the file binds to the pool: annotated with a pool type (a parameter, inline-typed or
 *   not), destructured as a pool member (`const { sql } = deps`), or declared to be one (`const db
 *   = ctx.sql`, typed, either branch of a ternary, one of several declarators);
 * - a pool member of anything (`deps.sql`, `ctx.sql`, optionally chained): a property or parameter
 *   name declared with a pool type anywhere in the packages, as JobContext and every Deps type
 *   declare `sql`, or an object property set to one (`{ handle: ctx.sql }`).
 *
 * Not caught (it would take the type checker): a pool reached through a name none of these shapes
 * binds, such as a function's return value or a member declared under another type's name.
 */
// Listing and reading the sources needs the file system: tests run in Node.
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const PACKAGES = new URL('../../../', import.meta.url);

type Source = [path: string, text: string];

/** Every package's TypeScript source, by path from packages/. */
async function sources(): Promise<Source[]> {
  const files = await readdir(PACKAGES, { recursive: true });
  const paths = files.filter((f) => /^[^/]+\/src\/.+\.ts$/u.test(f));
  return Promise.all(
    paths.map(async (path): Promise<Source> => [path, await readFile(new URL(path, PACKAGES), 'utf8')]),
  );
}

function isAllowed(path: string): boolean {
  return path.endsWith('/system.ts') || path === 'server/src/db.ts';
}

function withoutComments(text: string): string {
  return text.replaceAll(/\/\*[\s\S]*?\*\//gu, '').replaceAll(/^\s*\/\/.*$/gmu, '');
}

function namesOf(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].flatMap((m) => (m.groups?.name === undefined ? [] : [m.groups.name]));
}

function oneOf(names: Iterable<string>): string {
  return [...names].join('|');
}

/** The pool's type names: `Sql`, and every import or type alias of it in the packages. */
function poolTypes(texts: readonly string[]): Set<string> {
  const types = new Set(['Sql']);
  for (const text of texts) {
    for (const name of namesOf(text, /\bSql\s+as\s+(?<name>\w+)/gu)) types.add(name);
    for (const name of namesOf(text, /\btype\s+(?<name>\w+)\s*=\s*(?:postgres\.)?Sql\b/gu)) types.add(name);
  }
  return types;
}

/** A name annotated with a pool type (`name: Sql`, `name?: postgres.Sql<…>`, …): its `name` group. */
function annotatedPattern(types: Set<string>): RegExp {
  const type = String.raw`(?:(?:import\([^)]*\)|postgres)\.)?(?:${oneOf(types)})\b|ReturnType<typeof postgres>`;
  return new RegExp(String.raw`\b(?<name>\w+)\??\s*:\s*(?:${type})`, 'gu');
}

/**
 * Property and parameter names that hold the pool anywhere in the packages: declared with a pool type
 * (`sql: Sql`), or an object property set to a pool member (`{ handle: ctx.sql }`), to a fixpoint.
 */
function poolMembers(texts: readonly string[], types: Set<string>): Set<string> {
  const members = new Set(texts.flatMap((text) => namesOf(text, annotatedPattern(types))));
  for (let size = -1; size !== members.size;) {
    ({ size } = members);
    const property = new RegExp(
      String.raw`(?<![\w$.])(?<name>\w+)\s*:\s*(?:[\w$]+(?:\?\.|\.))+(?:${oneOf(members)})\b(?=\s*[,}])`,
      'gu',
    );
    for (const text of texts) for (const name of namesOf(text, property)) members.add(name);
  }
  return members;
}

/** Bindings a pool member lands in: `const { sql } = deps`, `({ sql, resend }) =>`, `{ sql: db }`. */
function destructured(text: string, members: Set<string>): string[] {
  if (members.size === 0) return [];
  const bindings = new RegExp(
    String.raw`(?:^|,)\s*(?<key>${oneOf(members)})\s*(?::\s*(?<alias>\w+))?\s*(?=,|$)`,
    'gu',
  );
  return [...text.matchAll(/\{(?<inside>[^{}]*)\}\s*(?=[=:),])/gu)].flatMap((block) =>
    [...(block.groups?.inside ?? '').trim().matchAll(bindings)].map(
      (m) => m.groups?.alias ?? m.groups?.key ?? '',
    ),
  );
}

/** A declaration's list (`const a = x, b: T = y;`): split at its top-level commas. */
const DECLARATION = /\b(?:const|let|var)\s+(?<list>[^;]+);/gu;

function topLevelParts(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const ch = list.charAt(i);
    if ('([{'.includes(ch)) depth += 1;
    if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  return [...parts, list.slice(start)];
}

/** Each declared name and its initializer (`db: typeof ctx.sql = cond ? ctx.sql : other`). */
function declarators(text: string): { name: string; init: string }[] {
  return [...text.matchAll(DECLARATION)].flatMap((m) =>
    topLevelParts(m.groups?.list ?? '').flatMap((part) => {
      const found = /^\s*(?<name>\w+)\s*(?::[^=]+)?=(?<init>[\s\S]*)$/u.exec(part);
      return found?.groups?.name === undefined
        ? []
        : [{ name: found.groups.name, init: found.groups.init ?? '' }];
    }),
  );
}

/** What an initializer evaluates to: itself, or either branch of a top-level ternary. */
function branches(init: string): string[] {
  const parts = topLevelParts(
    init.replaceAll('?.', '\u0000').replace(/^[^?]*\?/u, (m) => `${m.slice(0, -1)},`),
  );
  const ternary = parts.length > 1 ? parts.slice(1).join(',').split(':') : parts;
  return ternary.map((part) => part.replaceAll('\u0000', '?.').trim());
}

/**
 * Names this file binds to the pool: annotated, destructured as a pool member, or declared to be one
 * (a plain alias, a typed one, either branch of a ternary: an expression that is a pool member or a
 * bound name, never one that only passes the pool on), to a fixpoint.
 */
function boundNames(text: string, types: Set<string>, members: Set<string>): Set<string> {
  const names = new Set([...namesOf(text, annotatedPattern(types)), ...destructured(text, members)]);
  const declared = declarators(text);
  for (let size = -1; size !== names.size;) {
    ({ size } = names);
    const isPool = new RegExp(
      String.raw`^(?:(?:[\w$]+\??\.)+(?:${oneOf(members) || '(?!)'})|(?:${oneOf(names) || '(?!)'}))$`,
      'u',
    );
    for (const { name, init } of declared) if (branches(init).some((b) => isPool.test(b))) names.add(name);
  }
  names.delete('');
  return names;
}

const QUERY = String.raw`(?:<[^\x60]*?>)?\x60|\??\.(?:unsafe|begin|reserve)\(`;

/** Queries run on the pool in one file, as `path:line: code`; `members` are the packages' pool members. */
function poolQueriesIn(path: string, source: string, types: Set<string>, members: Set<string>): string[] {
  const text = withoutComments(source);
  const names = boundNames(text, types, members);
  const patterns = [
    names.size === 0 ? null : new RegExp(String.raw`(?<![\w.])(?:${oneOf(names)})(?:${QUERY})`, 'gu'),
    members.size === 0
      ? null
      : new RegExp(String.raw`(?<=\w|\)|\])\??\.(?:${oneOf(members)})(?:${QUERY})`, 'gu'),
  ];
  return patterns.flatMap((pattern) =>
    pattern === null
      ? []
      : [...text.matchAll(pattern)].map(
          (m) => `${path}:${String(text.slice(0, m.index).split('\n').length)}: ${m[0]}`,
        ),
  );
}

/** Queries run on the pool outside db.ts and the system.ts modules, across a set of sources. */
function rawPoolQueries(all: readonly Source[]): string[] {
  const texts = all.map(([, text]) => withoutComments(text));
  const types = poolTypes(texts);
  const members = poolMembers(texts, types);
  return all
    .filter(([path]) => !isAllowed(path))
    .flatMap(([path, text]) => poolQueriesIn(path, text, types, members))
    .toSorted();
}

describe('the raw connection', () => {
  it('is used only in the system.ts modules and db.ts', async () => {
    const all = await sources();
    expect(all.length).toBeGreaterThan(100);
    expect(rawPoolQueries(all)).toStrictEqual([]);
  });

  it('is caught in every shape this codebase writes (the check is not vacuous)', () => {
    const sample: Source[] = [
      [
        'server/src/area/deps.ts',
        [
          "import type { Sql as Pool } from '../db.ts';",
          'export interface AreaDeps { sql: Sql; now?: Date }',
          'export interface JobContext { sql: Pool; signal: AbortSignal }',
        ].join('\n'),
      ],
      [
        'server/src/area/leak.ts',
        [
          'export async function viaDeps(deps: AreaDeps) {',
          '  await deps.sql<{ n: number }[]>`select 1`;',
          '}',
          'export async function viaDestructuring(deps: AreaDeps) {',
          '  const { sql } = deps;',
          '  await sql`select 2`;',
          '}',
          'export async function viaContext(ctx: JobContext) {',
          '  await ctx.sql`select 3`;',
          '}',
          'export async function viaInlineType(pool: postgres.Sql, db: { pool: Pool }) {',
          '  await pool.unsafe("select 4");',
          '  await db.pool.begin(async () => undefined);',
          '}',
          'export async function viaAlias(ctx: JobContext) {',
          '  const conn = ctx.sql;',
          '  await conn`select 5`;',
          '}',
          'export async function viaParameter({ sql: raw }: AreaDeps) {',
          '  await raw`select 6`;',
          '}',
          'export async function viaOptional(deps: AreaDeps) {',
          '  await deps.sql?.unsafe("select 7");',
          '}',
          'export async function viaTypedAlias(ctx: JobContext) {',
          '  const db: typeof ctx.sql = ctx.sql;',
          '  await db`select 8`;',
          '}',
          'export async function viaTernary(ctx: JobContext, other: TxSql, use: boolean) {',
          '  const db = use ? ctx.sql : other;',
          '  await db`select 9`;',
          '}',
          'export async function viaList(ctx: JobContext) {',
          '  const n = 1, db = ctx.sql;',
          '  await db.unsafe("select 10");',
          '}',
          'export async function viaObject(ctx: JobContext) {',
          '  const holder = { handle: ctx.sql, at: 1 };',
          '  await holder.handle`select 11`;',
          '}',
        ].join('\n'),
      ],
      [
        'server/src/area/fine.ts',
        [
          'export async function fine(ctx: { tx: TxSql }, deps: AreaDeps) {',
          '  const sql = ctx.tx;',
          '  await sql`select 1`;',
          '  await ctx.tx`select 2`;',
          '  await withUser(deps.sql, user, async ({ tx }) => tx`select 3`);',
          '  return String.raw`a\\b`;',
          '}',
        ].join('\n'),
      ],
      ['server/src/area/system.ts', 'export async function own(sql: Sql) {\n  await sql`select 1`;\n}'],
    ];
    expect(rawPoolQueries(sample)).toStrictEqual(
      [
        'server/src/area/leak.ts:2: .sql<{ n: number }[]>`',
        'server/src/area/leak.ts:6: sql`',
        'server/src/area/leak.ts:9: .sql`',
        'server/src/area/leak.ts:12: pool.unsafe(',
        'server/src/area/leak.ts:13: .pool.begin(',
        'server/src/area/leak.ts:17: conn`',
        'server/src/area/leak.ts:20: raw`',
        'server/src/area/leak.ts:23: .sql?.unsafe(',
        'server/src/area/leak.ts:27: db`',
        'server/src/area/leak.ts:31: db`',
        'server/src/area/leak.ts:35: db.unsafe(',
        'server/src/area/leak.ts:39: .handle`',
      ].toSorted(),
    );
  });
});
