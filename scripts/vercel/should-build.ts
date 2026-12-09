/**
 * Vercel's Ignored Build Step for every project in this repo (D-157). Vercel runs it before
 * anything is installed, from the app's own folder:
 *
 *   node ../../scripts/vercel/should-build-cli.ts <app>
 *
 * Exit 0 skips the build, exit 1 builds. It builds when a file changed between the last deployed
 * commit (`VERCEL_GIT_PREVIOUS_SHA`) and HEAD that is inside `apps/<app>`, inside a workspace
 * package the app depends on (`workspace:` dependencies, followed through every package), or one of
 * GLOBAL_FILES. A push that only touches docs or another app builds nothing.
 *
 * It never holds a deploy back by mistake: with no previous commit, a commit git cannot find (a
 * shallow clone, a rewritten branch), an empty diff or any error, it builds.
 *
 * Plain Node 24, which strips the types by itself: no dependencies, no enum, no namespace, no
 * parameter properties, and relative imports would need their `.ts`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/** What Vercel reads from the Ignored Build Step: 1 builds, 0 skips. */
export const BUILD = 1;
export const SKIP = 0;

/** Root files every build reads, and this script: a change to any of them builds every app. */
export const GLOBAL_FILES: readonly string[] = [
  'bun.lock',
  'package.json',
  'tsconfig.base.json',
  'scripts/vercel/should-build.ts',
  'scripts/vercel/should-build-cli.ts',
];

/** Everything the decision reads from outside. Paths are relative to the repo root, with `/`. */
export interface Io {
  /** The text of a file, or null when there is none. */
  readFile: (file: string) => string | null;
  /** The names in a folder, or none when it is not there. */
  listDir: (dir: string) => readonly string[];
  /** `git diff --name-only -z --no-renames <from> HEAD`, or null when git cannot answer. */
  gitDiffNames: (from: string) => string | null;
}

export interface Workspace {
  /** The package's folder, e.g. `packages/core`. */
  dir: string;
  /** Its package.json name. */
  name: string;
  /** Names of the workspace packages it depends on, sorted. */
  dependsOn: string[];
}

export interface Decision {
  build: boolean;
  reason: string;
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(file: string, text: string): Record<string, unknown> {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
  if (!isRecord(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed;
}

/** The workspace packages a package.json depends on: every dependency whose version is `workspace:…`. */
function workspaceDependencies(manifest: Record<string, unknown>): string[] {
  const names = DEPENDENCY_FIELDS.flatMap((field) => {
    const dependencies = manifest[field];
    if (!isRecord(dependencies)) return [];
    return Object.entries(dependencies)
      .filter(([, version]) => typeof version === 'string' && version.startsWith('workspace:'))
      .map(([name]) => name);
  });
  return [...new Set(names)].toSorted();
}

/** The folders a root workspace pattern names. Only `<folder>/*` is understood, which is all this repo uses. */
function patternDirs(pattern: string, io: Io): string[] {
  const match = /^(?<parent>[A-Za-z0-9._-]+)\/\*$/u.exec(pattern);
  const parent = match?.groups?.parent;
  if (parent === undefined) throw new Error(`unsupported workspace pattern: ${pattern}`);
  return io.listDir(parent).map((name) => `${parent}/${name}`);
}

/** Every workspace package of the repo, sorted by folder. */
export function readWorkspaces(io: Io): Workspace[] {
  const rootText = io.readFile('package.json');
  if (rootText === null) throw new Error('package.json is missing');
  const patterns = parseJson('package.json', rootText).workspaces;
  if (!Array.isArray(patterns) || patterns.length === 0) throw new Error('package.json has no workspaces');

  const dirs = patterns.flatMap((pattern) => patternDirs(String(pattern), io)).toSorted();
  return dirs.flatMap((dir) => {
    const file = `${dir}/package.json`;
    const text = io.readFile(file);
    // A folder without a package.json is not a workspace: a stray file, or an app of another kind.
    if (text === null) return [];
    const manifest = parseJson(file, text);
    if (typeof manifest.name !== 'string' || manifest.name === '') throw new Error(`${file} has no name`);
    return [{ dir, name: manifest.name, dependsOn: workspaceDependencies(manifest) }];
  });
}

/** The folders whose changes rebuild an app: its own, and every workspace package it depends on. Sorted. */
export function watchedDirs(app: string, workspaces: readonly Workspace[]): string[] {
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(app)) throw new Error(`not an app name: ${JSON.stringify(app)}`);
  const root = workspaces.find((workspace) => workspace.dir === `apps/${app}`);
  if (root === undefined) throw new Error(`no app at apps/${app}`);

  const byName = new Map(workspaces.map((workspace) => [workspace.name, workspace]));
  const seen = new Set<string>([root.dir]);
  const queue: Workspace[] = [root];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const name of next.dependsOn) {
      const dependency = byName.get(name);
      if (dependency === undefined) {
        throw new Error(`${next.name} depends on ${name}, which is not a workspace`);
      }
      if (!seen.has(dependency.dir)) {
        seen.add(dependency.dir);
        queue.push(dependency);
      }
    }
  }
  return [...seen].toSorted();
}

/** The paths in what `git diff --name-only -z` prints: NUL-separated, so no name is ever quoted or split. */
export function parseChangedFiles(output: string): string[] {
  return output.split('\0').filter((name) => name !== '');
}

function isInside(file: string, dir: string): boolean {
  return file.startsWith(`${dir}/`);
}

function count(files: readonly string[]): string {
  return `${files.length} ${files.length === 1 ? 'file' : 'files'} changed`;
}

/** A full or abbreviated commit id. Anything else from the environment never reaches git. */
const COMMIT_ID = /^[0-9a-f]{7,64}$/u;

interface DecideInput {
  app: string;
  /** `VERCEL_GIT_PREVIOUS_SHA`: the last commit Vercel deployed for this project and branch. */
  previousSha: string | undefined;
  io: Io;
}

/** Whether a push needs this app built, and why. Throws only on a repo it cannot read. */
export function decide({ app, previousSha, io }: DecideInput): Decision {
  const watched = watchedDirs(app, readWorkspaces(io));
  if (previousSha === undefined || previousSha === '') {
    return { build: true, reason: 'no previous deployment to compare with' };
  }
  if (!COMMIT_ID.test(previousSha)) {
    return { build: true, reason: 'the previous commit id is not a commit id' };
  }

  const diff = io.gitDiffNames(previousSha);
  if (diff === null) return { build: true, reason: `git could not compare ${previousSha} with HEAD` };
  const changed = parseChangedFiles(diff);
  if (changed.length === 0) return { build: true, reason: `no files changed since ${previousSha}` };

  const hit = changed.find(
    (file) => GLOBAL_FILES.includes(file) || watched.some((dir) => isInside(file, dir)),
  );
  if (hit !== undefined) return { build: true, reason: `${hit} changed` };
  return { build: false, reason: `${count(changed)}, none in ${watched.join(', ')}` };
}

interface RunInput {
  /** The arguments after the script's name: exactly one app. */
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  io: Io;
  print: (line: string) => void;
}

/** The whole step: decides, prints one line, and returns the exit code. Never throws. */
export function run({ argv, env, io, print }: RunInput): number {
  const [app] = argv;
  if (app === undefined || argv.length !== 1) {
    print('should-build: build (usage: node scripts/vercel/should-build-cli.ts <app>)');
    return BUILD;
  }
  try {
    const decision = decide({ app, previousSha: env.VERCEL_GIT_PREVIOUS_SHA, io });
    print(`should-build ${app}: ${decision.build ? 'build' : 'skip'} (${decision.reason})`);
    return decision.build ? BUILD : SKIP;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    print(`should-build ${app}: build (could not decide: ${message})`);
    return BUILD;
  }
}

/**
 * The real file system and git, rooted at the repo. Synchronous on purpose: one short process that
 * reads a handful of small files and asks git once.
 */
export function nodeIo(repoRoot: string): Io {
  return {
    readFile: (file) => {
      try {
        // oxlint-disable-next-line node/no-sync -- see nodeIo
        return readFileSync(path.join(repoRoot, file), 'utf8');
      } catch {
        return null;
      }
    },
    listDir: (dir) => {
      try {
        // oxlint-disable-next-line node/no-sync -- see nodeIo
        return readdirSync(path.join(repoRoot, dir));
      } catch {
        return [];
      }
    },
    gitDiffNames: (from) => {
      try {
        // oxlint-disable-next-line node/no-sync -- see nodeIo
        return execFileSync('git', ['diff', '--name-only', '-z', '--no-renames', from, 'HEAD', '--'], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 64 * 1024 * 1024,
        });
      } catch {
        return null;
      }
    },
  };
}

/** Runs the check for this process and sets its exit code: 0 skips the build, 1 builds. */
export function cli(): void {
  const repoRoot = path.resolve(import.meta.dirname, '../..');
  process.exitCode = run({
    argv: process.argv.slice(2),
    env: process.env,
    io: nodeIo(repoRoot),
    print: (line) => {
      process.stdout.write(`${line}\n`);
    },
  });
}
