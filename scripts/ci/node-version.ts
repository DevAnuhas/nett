/**
 * The Node that CI runs on. `.nvmrc` pins one exact version, which actions/setup-node installs in
 * every job that runs Node tooling (.github/actions/setup), and that version must satisfy
 * package.json's `engines.node`, the floor the code needs (Promise.try, for one). Vitest, Next,
 * Playwright and TypeScript's tsc start with `#!/usr/bin/env node`: without the pin they run on
 * whatever Node the runner image ships. nodeProblems is pure; the setup action runs this file.
 *
 * Usage: node scripts/ci/node-version.ts (after setup-node). Exits 1 with each problem. Node runs
 * it as TypeScript from 22.18 and 23.6 on; an older Node refuses the file, which fails the step too.
 */
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorAnnotation } from './annotations.ts';

const ANNOTATION_TITLE = 'Node version';

/** What the check reads, each from its one place. */
export interface NodeFacts {
  /** package.json's engines.node: ">=24". */
  readonly engines: string;
  /** .nvmrc's one exact version: "24.22.3". */
  readonly pin: string;
  /** The Node running now: process.versions.node. */
  readonly running: string;
  /** In GitHub Actions, where setup-node has installed the pin. */
  readonly ci: boolean;
}

/** "24.22.3" → [24, 22, 3]; "24" → [24, 0, 0]. */
function numbers(version: string): [number, number, number] {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number);
  return [major, minor, patch];
}

/** Whether `version` is at or above `floor`, each as major[.minor[.patch]], compared part by part. */
function atLeast(version: string, floor: string): boolean {
  const have = numbers(version);
  const need = numbers(floor);
  for (let index = 0; index < 3; index += 1) {
    if (have[index] !== need[index]) return (have[index] ?? 0) > (need[index] ?? 0);
  }
  return true;
}

/**
 * What is wrong with this Node, if anything, each in one sentence: the running Node below the
 * engines floor; the pin not one exact version, or below the floor; and in CI, where setup-node
 * has run, the running Node not the pin (the image's own Node came through).
 */
export function nodeProblems({ engines, pin, running, ci }: NodeFacts): string[] {
  const floor = /^>=\s*(?<floor>\d+(?:\.\d+){0,2})$/u.exec(engines)?.groups?.floor;
  if (floor === undefined) return [`engines.node "${engines}" is not ">=<version>", the one form this reads`];
  const problems: string[] = [];
  if (!/^\d+\.\d+\.\d+$/u.test(pin)) {
    problems.push(`.nvmrc "${pin}" is not one exact version (major.minor.patch)`);
  } else if (!atLeast(pin, floor)) {
    problems.push(`.nvmrc pins ${pin}, below engines ${engines}`);
  }
  if (!atLeast(running, floor)) problems.push(`Node ${running} is below engines ${engines}`);
  if (ci && running !== pin) problems.push(`CI runs Node ${running}, not the ${pin} that .nvmrc pins`);
  return problems;
}

/** package.json's engines.node, or "" when it has none. */
export function enginesNode(manifest: unknown): string {
  const engines: unknown =
    typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'engines') : undefined;
  const node: unknown =
    typeof engines === 'object' && engines !== null ? Reflect.get(engines, 'node') : undefined;
  return typeof node === 'string' ? node : '';
}

/**
 * Whether this module is the file Node was asked to run. `import.meta.main` says so where Node has
 * it (22.18 and 24.2 on); Node 23.6 to 23.11 and 24.0 to 24.1 run TypeScript without it, so there
 * the module's own path is compared with the script Node was given. Without that, the check would
 * never run on those versions, and so pass.
 *
 * Both paths go through realpath: Node resolves symlinks in the module's URL but not in
 * process.argv[1], so a script given through a symlinked directory (or macOS's /tmp, which is
 * /private/tmp) would otherwise never match. A path that cannot be resolved throws, which fails the
 * step: closed, never open.
 */
export function isEntry(
  runAsMain: boolean | undefined,
  moduleUrl: string,
  script?: string,
  realpath: (file: string) => string = realpathSync,
): boolean {
  if (runAsMain !== undefined) return runAsMain;
  if (script === undefined) return false;
  return realpath(fileURLToPath(moduleUrl)) === realpath(path.resolve(script));
}

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<number> {
  const root = new URL('../../', import.meta.url);
  const manifest: unknown = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  const engines = enginesNode(manifest);
  const nvmrc = await readFile(new URL('.nvmrc', root), 'utf8');
  const pin = nvmrc.trim();
  const running = process.versions.node;
  write(`Node ${running} (.nvmrc ${pin}, engines ${engines})`);
  const problems = nodeProblems({ engines, pin, running, ci: process.env.GITHUB_ACTIONS === 'true' });
  for (const problem of problems) write(errorAnnotation(ANNOTATION_TITLE, problem));
  return problems.length === 0 ? 0 : 1;
}

/**
 * Runs `check` when `entry` says this module is the file Node was asked to run, and returns its exit
 * code; undefined when the module was only imported. Fails closed, with the annotation, on any
 * failure: in the check (a file it cannot read), and in deciding whether to run it (isEntry's realpath
 * throws for a path it cannot resolve), which would otherwise end the step in a bare stack trace.
 */
export async function runIfEntry(
  entry: () => boolean,
  check: () => Promise<number>,
  out: (line: string) => void,
): Promise<number | undefined> {
  try {
    if (!entry()) return undefined;
    return await check();
  } catch (error) {
    out(
      errorAnnotation(
        ANNOTATION_TITLE,
        `could not check: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return 1;
  }
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
const code = await runIfEntry(
  // Typed boolean, but undefined at run time on the Nodes that predate it (see isEntry).
  () => isEntry(import.meta.main, import.meta.url, process.argv[1]),
  main,
  write,
);
if (code !== undefined) process.exitCode = code;
