/**
 * Vercel's Ignored Build Step (D-157): each project builds only when a push touched its app, a
 * workspace package it depends on, or one of the few root files every build reads.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs the script in a child process, as Vercel does
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  BUILD,
  GLOBAL_FILES,
  SKIP,
  decide,
  nodeIo,
  parseChangedFiles,
  readWorkspaces,
  run,
  watchedDirs,
} from './should-build.ts';
import type { Io, Workspace } from './should-build.ts';

const REPO_ROOT = decodeURIComponent(new URL('../../', import.meta.url).pathname);

/** A made-up repo: two apps, three packages, one of them used by nothing. */
const FILES: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({ workspaces: ['apps/*', 'packages/*'] }),
  'apps/site/package.json': JSON.stringify({
    name: 'site',
    dependencies: { '@acme/tokens': 'workspace:*', next: '16.0.0' },
  }),
  'apps/web/package.json': JSON.stringify({
    name: 'web',
    dependencies: { '@acme/server': 'workspace:*' },
    devDependencies: { '@acme/tokens': 'workspace:^' },
  }),
  'packages/tokens/package.json': JSON.stringify({ name: '@acme/tokens' }),
  'packages/server/package.json': JSON.stringify({
    name: '@acme/server',
    dependencies: { '@acme/core': 'workspace:*' },
  }),
  'packages/core/package.json': JSON.stringify({ name: '@acme/core' }),
};

const DIRS: Readonly<Record<string, readonly string[]>> = {
  apps: ['site', 'web', '.DS_Store'],
  packages: ['tokens', 'server', 'core', 'README.md'],
};

/** An Io over the made-up repo whose git answers with `diff`, or fails when `diff` is null. */
function fakeIo(diff: string | null, files: Readonly<Record<string, string>> = FILES): Io {
  return {
    readFile: (path) => files[path] ?? null,
    listDir: (path) => DIRS[path] ?? [],
    gitDiffNames: () => diff,
  };
}

/** The changed files as `git diff --name-only -z` prints them. */
function nul(...paths: string[]): string {
  return paths.map((path) => `${path}\0`).join('');
}

const PREVIOUS = 'a1b2c3d';

function describeDecision(decision: { build: boolean; reason: string }): string {
  return `${decision.build ? 'build' : 'skip'}: ${decision.reason}`;
}

/** The decision for an app when the last deployed commit is PREVIOUS and git prints `diff`. */
function decideFor(app: string, diff: string | null): string {
  return describeDecision(decide({ app, previousSha: PREVIOUS, io: fakeIo(diff) }));
}

function workspaces(files: Readonly<Record<string, string>> = FILES): Workspace[] {
  return readWorkspaces(fakeIo('', files));
}

/** The made-up repo without one file. */
function without(file: string): Record<string, string> {
  return Object.fromEntries(Object.entries(FILES).filter(([name]) => name !== file));
}

interface RunResult {
  code: number;
  lines: string[];
}

/** Runs the whole step as Vercel would with these arguments, over an Io. */
function runWith(argv: string[], io: Io, previousSha: string = PREVIOUS): RunResult {
  const lines: string[] = [];
  const code = run({
    argv,
    env: { VERCEL_GIT_PREVIOUS_SHA: previousSha },
    io,
    print: (line) => {
      lines.push(line);
    },
  });
  return { code, lines };
}

const REAL = nodeIo(REPO_ROOT);

/** Runs the script as Vercel does: plain node, from an app's folder, nothing installed for it. */
function runAsVercel(app: string, previousSha: string | null): { status: number | null; out: string } {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
  if (previousSha !== null) env.VERCEL_GIT_PREVIOUS_SHA = previousSha;
  // oxlint-disable-next-line node/no-sync -- one short child process per test; the exit code is the point
  const result = spawnSync(process.execPath, ['../../scripts/vercel/should-build-cli.ts', app], {
    cwd: `${REPO_ROOT}apps/web`,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, out: result.stdout.trim() };
}

/** The root package.json's packageManager, e.g. bun@1.4.5. */
function repoPackageManager(): string {
  const match = /"packageManager": "(?<manager>bun@[0-9.]+)"/u.exec(REAL.readFile('package.json') ?? '');
  return match?.groups?.manager ?? 'no packageManager in package.json';
}

function siteVercelConfig(): unknown {
  return JSON.parse(REAL.readFile('apps/site/vercel.json') ?? '{}');
}

/** The module specifiers a source file imports. */
function importedSpecifiers(source: string): string[] {
  return [...source.matchAll(/^import\s[^'"]*['"](?<specifier>[^'"]+)['"]/gmu)].map(
    (match) => match.groups?.specifier ?? '',
  );
}

describe('readWorkspaces', () => {
  it('reads every package under the root globs, with the workspace packages it depends on', () => {
    expect(workspaces()).toStrictEqual([
      { dir: 'apps/site', name: 'site', dependsOn: ['@acme/tokens'] },
      { dir: 'apps/web', name: 'web', dependsOn: ['@acme/server', '@acme/tokens'] },
      { dir: 'packages/core', name: '@acme/core', dependsOn: [] },
      { dir: 'packages/server', name: '@acme/server', dependsOn: ['@acme/core'] },
      { dir: 'packages/tokens', name: '@acme/tokens', dependsOn: [] },
    ]);
  });

  it('leaves out folders without a package.json, such as stray files', () => {
    expect(workspaces().map((w) => w.dir)).not.toContain('apps/.DS_Store');
  });

  it.each([
    ['dependencies', { dependencies: { '@acme/core': 'workspace:*' } }],
    ['devDependencies', { devDependencies: { '@acme/core': 'workspace:~' } }],
    ['peerDependencies', { peerDependencies: { '@acme/core': 'workspace:1.2.3' } }],
    ['optionalDependencies', { optionalDependencies: { '@acme/core': 'workspace:^' } }],
  ])('counts a workspace dependency in %s', (_field, fields) => {
    const files = { ...FILES, 'apps/site/package.json': JSON.stringify({ name: 'site', ...fields }) };
    expect(workspaces(files).find((w) => w.dir === 'apps/site')?.dependsOn).toStrictEqual(['@acme/core']);
  });

  it('does not count a registry dependency that happens to share a workspace name', () => {
    const files = {
      ...FILES,
      'apps/site/package.json': JSON.stringify({ name: 'site', dependencies: { '@acme/core': '1.0.0' } }),
    };
    expect(workspaces(files).find((w) => w.dir === 'apps/site')?.dependsOn).toStrictEqual([]);
  });

  it.each([
    ['no root package.json', without('package.json'), 'package.json is missing'],
    [
      'a root package.json that is not JSON',
      { ...FILES, 'package.json': '{' },
      'package.json is not valid JSON',
    ],
    [
      'a root package.json that is a list',
      { ...FILES, 'package.json': '[]' },
      'package.json is not a JSON object',
    ],
    ['no workspaces', { ...FILES, 'package.json': '{}' }, 'package.json has no workspaces'],
    [
      'a glob it cannot read',
      { ...FILES, 'package.json': JSON.stringify({ workspaces: ['apps/**'] }) },
      'unsupported workspace pattern: apps/**',
    ],
    [
      'a package without a name',
      { ...FILES, 'packages/core/package.json': '{}' },
      'packages/core/package.json has no name',
    ],
  ])('refuses %s', (_what, files, message) => {
    expect(() => workspaces(files)).toThrow(message);
  });
});

describe('watchedDirs', () => {
  it('watches the app and every workspace package it depends on, directly or not', () => {
    expect(watchedDirs('web', workspaces())).toStrictEqual([
      'apps/web',
      'packages/core',
      'packages/server',
      'packages/tokens',
    ]);
    expect(watchedDirs('site', workspaces())).toStrictEqual(['apps/site', 'packages/tokens']);
  });

  it('ends when two packages depend on each other', () => {
    const files = {
      ...FILES,
      'packages/core/package.json': JSON.stringify({
        name: '@acme/core',
        dependencies: { '@acme/server': 'workspace:*' },
      }),
    };
    expect(watchedDirs('web', workspaces(files))).toStrictEqual([
      'apps/web',
      'packages/core',
      'packages/server',
      'packages/tokens',
    ]);
  });

  it('refuses an app that is not in apps/', () => {
    expect(() => watchedDirs('blog', workspaces())).toThrow('no app at apps/blog');
    expect(() => watchedDirs('tokens', workspaces())).toThrow('no app at apps/tokens');
  });

  it.each(['', '../web', 'apps/site', 'site/', '.'])('refuses %j as an app name', (app) => {
    expect(() => watchedDirs(app, workspaces())).toThrow('app name');
  });

  it('refuses a workspace dependency that no package provides', () => {
    const files = {
      ...FILES,
      'apps/site/package.json': JSON.stringify({
        name: 'site',
        dependencies: { '@acme/gone': 'workspace:*' },
      }),
    };
    expect(() => watchedDirs('site', workspaces(files))).toThrow(
      'site depends on @acme/gone, which is not a workspace',
    );
  });
});

describe('parseChangedFiles', () => {
  it('splits what git prints with -z, and keeps odd names whole', () => {
    expect(parseChangedFiles(nul('docs/site.md', 'apps/site/a b.md', 'apps/site/ෆ.mdx'))).toStrictEqual([
      'docs/site.md',
      'apps/site/a b.md',
      'apps/site/ෆ.mdx',
    ]);
  });

  it('is empty for an empty diff', () => {
    expect(parseChangedFiles('')).toStrictEqual([]);
  });
});

describe('decide', () => {
  it('builds when a file inside the app changed', () => {
    expect(decideFor('site', nul('docs/site.md', 'apps/site/src/app/page.tsx'))).toBe(
      'build: apps/site/src/app/page.tsx changed',
    );
  });

  it('builds when a workspace package the app depends on changed', () => {
    expect(decideFor('site', nul('packages/tokens/src/colors.ts'))).toBe(
      'build: packages/tokens/src/colors.ts changed',
    );
  });

  it('builds when a package the app depends on through another changed', () => {
    expect(decideFor('web', nul('packages/core/src/money.ts'))).toBe(
      'build: packages/core/src/money.ts changed',
    );
  });

  it.each(GLOBAL_FILES)('builds every app when %s changed', (file) => {
    expect([decideFor('site', nul(file)), decideFor('web', nul(file))]).toStrictEqual([
      `build: ${file} changed`,
      `build: ${file} changed`,
    ]);
  });

  it('names the root files every build reads', () => {
    expect(GLOBAL_FILES).toStrictEqual([
      'bun.lock',
      'package.json',
      'tsconfig.base.json',
      'scripts/vercel/should-build.ts',
      'scripts/vercel/should-build-cli.ts',
    ]);
  });

  it('skips when only docs, other apps and packages it does not use changed', () => {
    expect(
      decideFor('site', nul('docs/DECISIONS.md', 'apps/web/src/app/page.tsx', 'packages/core/src/money.ts')),
    ).toBe('skip: 3 files changed, none in apps/site, packages/tokens');
  });

  it('skips for one changed file, in the singular', () => {
    expect(decideFor('site', nul('README.md'))).toBe(
      'skip: 1 file changed, none in apps/site, packages/tokens',
    );
  });

  it('does not take a folder with a longer name for the app', () => {
    expect(decideFor('site', nul('apps/site-old/page.tsx', 'packages/tokens-next/a.ts'))).toBe(
      'skip: 2 files changed, none in apps/site, packages/tokens',
    );
  });

  it('does not take a nested file of the same name for a root file', () => {
    expect(decideFor('site', nul('apps/web/package.json', 'docs/bun.lock'))).toBe(
      'skip: 2 files changed, none in apps/site, packages/tokens',
    );
  });

  it.each([undefined, ''])('builds when Vercel gives no previous commit (%j)', (previousSha) => {
    const decision = decide({ app: 'site', previousSha, io: fakeIo(nul('docs/site.md')) });
    expect(describeDecision(decision)).toBe('build: no previous deployment to compare with');
  });

  it('builds when git cannot compare with the previous commit', () => {
    expect(decideFor('site', null)).toBe('build: git could not compare a1b2c3d with HEAD');
  });

  it('builds when nothing changed, which is a redeploy of the same commit', () => {
    expect(decideFor('site', '')).toBe('build: no files changed since a1b2c3d');
  });

  it.each(['-rf', '--output=x', 'HEAD~1; rm -rf .', 'main', 'g123456', 'abc'])(
    'builds without asking git about %j, which is not a commit id',
    (previousSha) => {
      const io: Io = {
        ...fakeIo(nul('docs/site.md')),
        gitDiffNames: () => {
          throw new Error('git must not be asked');
        },
      };
      expect(decide({ app: 'site', previousSha, io })).toStrictEqual({
        build: true,
        reason: 'the previous commit id is not a commit id',
      });
    },
  );
});

describe('run', () => {
  it('exits 1 to build and 0 to skip, as Vercel reads the Ignored Build Step', () => {
    expect([BUILD, SKIP]).toStrictEqual([1, 0]);
  });

  it('skips with exit 0 and says why', () => {
    expect(runWith(['site'], fakeIo(nul('docs/site.md')))).toStrictEqual({
      code: 0,
      lines: ['should-build site: skip (1 file changed, none in apps/site, packages/tokens)'],
    });
  });

  it('builds with exit 1 and says why', () => {
    expect(runWith(['site'], fakeIo(nul('apps/site/vercel.json')))).toStrictEqual({
      code: 1,
      lines: ['should-build site: build (apps/site/vercel.json changed)'],
    });
  });

  it.each([[[]], [['site', 'web']]])('builds when called with %j instead of one app name', (argv) => {
    expect(runWith(argv, fakeIo(nul('docs/site.md')))).toStrictEqual({
      code: 1,
      lines: ['should-build: build (usage: node scripts/vercel/should-build-cli.ts <app>)'],
    });
  });

  it('builds when anything goes wrong, so a broken check never holds a deploy back', () => {
    expect(runWith(['blog'], fakeIo(nul('docs/site.md')))).toStrictEqual({
      code: 1,
      lines: ['should-build blog: build (could not decide: no app at apps/blog)'],
    });
  });

  it('builds when the repo cannot be read at all', () => {
    expect(runWith(['site'], fakeIo(nul('docs/site.md'), {}))).toStrictEqual({
      code: 1,
      lines: ['should-build site: build (could not decide: package.json is missing)'],
    });
  });
});

describe('the real repository', () => {
  const real = readWorkspaces(REAL);

  it('finds the website and the packages it is built from', () => {
    expect(watchedDirs('site', real)).toStrictEqual(['apps/site', 'packages/core', 'packages/tokens']);
  });

  it('finds the web app and the packages it is built from', () => {
    expect(watchedDirs('web', real)).toStrictEqual([
      'apps/web',
      'packages/app-api',
      'packages/core',
      'packages/mcp',
      'packages/server',
    ]);
  });

  it('watches every app in apps/ that has a package.json, starting with its own folder', () => {
    const apps = real.filter((workspace) => workspace.dir.startsWith('apps/')).map((w) => w.dir.slice(5));
    expect(apps.map((app) => watchedDirs(app, real)[0])).toStrictEqual(apps.map((app) => `apps/${app}`));
  });

  it('is what the website tells Vercel to run, with the install pinned to the repo’s bun', () => {
    expect(siteVercelConfig()).toMatchObject({
      ignoreCommand: 'node ../../scripts/vercel/should-build-cli.ts site',
      installCommand: `bunx ${repoPackageManager()} install --frozen-lockfile`,
    });
  });
});

describe('the script itself', () => {
  const source = REAL.readFile('scripts/vercel/should-build.ts') ?? '';
  const entry = REAL.readFile('scripts/vercel/should-build-cli.ts') ?? '';

  it('has an entry that imports only the check and always runs it', () => {
    expect(importedSpecifiers(entry)).toStrictEqual(['./should-build.ts']);
    expect(entry).toMatch(/^cli\(\);$/mu);
  });

  it('imports nothing but Node, so it runs before anything is installed', () => {
    const specifiers = importedSpecifiers(source);
    expect([specifiers.length > 0, specifiers.filter((s) => !s.startsWith('node:'))]).toStrictEqual([
      true,
      [],
    ]);
  });

  it('uses only TypeScript that Node can strip: no enum, namespace or parameter property', () => {
    expect(source.match(/^\s*(?:export\s+)?(?:const\s+)?(?:enum|namespace)\s/gmu)).toBeNull();
    expect(source.match(/constructor\s*\([^)]*\b(?:public|private|protected|readonly)\s/gu)).toBeNull();
  });

  it('runs under plain Node and builds when there is nothing to compare with', () => {
    expect(runAsVercel('site', null)).toStrictEqual({
      status: 1,
      out: 'should-build site: build (no previous deployment to compare with)',
    });
  });

  it('never hands git anything but a commit id', () => {
    expect(runAsVercel('site', 'HEAD')).toStrictEqual({
      status: 1,
      out: 'should-build site: build (the previous commit id is not a commit id)',
    });
  });

  it('asks the real git, from whichever folder Vercel starts it in, and builds when the commit is unknown', () => {
    const unknown = '0'.repeat(40);
    expect(runAsVercel('site', unknown)).toStrictEqual({
      status: 1,
      out: `should-build site: build (git could not compare ${unknown} with HEAD)`,
    });
  });
});
