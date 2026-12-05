/**
 * Whether a change touches the iPhone app, its fixtures, or the sources they are generated from
 * (D-120). The iOS workflow's `changes` job runs this. The two required iOS checks, `generated` and
 * `ios-build`, run their work only when it answers `ios=true`, and pass on Linux in seconds when it
 * answers `ios=false`, so a PR that doesn't touch the app never waits for a Mac.
 *
 *   EVENT=pull_request BASE=<base sha> HEAD=<head sha> bun scripts/ci/ios-paths.ts
 *   EVENT=push BASE=<before> HEAD=<after> bun scripts/ci/ios-paths.ts
 *
 * Writes `ios=true|false` to $GITHUB_OUTPUT (stdout when unset). Exits non-zero when it cannot
 * tell (a missing commit), so a broken check fails the required checks instead of skipping them.
 * packages/core/test/scripts/ios-paths.test.ts holds it to its cases.
 */
import { appendFile } from 'node:fs/promises';
import { run } from '../shortcut/run.ts';

/** The one list. A path ending in `/` covers everything under it; any other path is exact. */
export const IOS_PATHS: readonly string[] = [
  'apps/ios/',
  'packages/app-api/fixtures/',
  'packages/core/src/money.ts',
  'packages/core/src/institutions.ts',
  'packages/core/src/legal-links.ts',
  'packages/core/src/parsers/',
  'packages/core/test/parsers/shortcut-corpus.ts',
  'packages/core/test/fixtures/scenarios/',
  'shortcut/manifest.json',
  'apps/web/public/institutions/',
  '.github/workflows/ios.yml',
  'scripts/ci/ios-paths.ts',
];

/** The first changed file that is the app's, or null when none is. */
export function firstIosPath(files: readonly string[]): string | null {
  return (
    files.find((file) => IOS_PATHS.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p))) ?? null
  );
}

const NO_COMMIT = /^0+$/u;

/** The git range to compare, or null when every check should run (no base to compare with). */
export function diffRange(event: string, base: string, head: string): string | null {
  if (event !== 'pull_request' && event !== 'push') return null;
  if (base === '' || head === '' || NO_COMMIT.test(base)) return null;
  // A PR is what it adds from its merge base; a push is what it moved main by.
  return event === 'pull_request' ? `${base}...${head}` : `${base}..${head}`;
}

/** The answer for this run, and why (for the job log). */
export async function decide(
  event: string,
  base: string,
  head: string,
  changedFiles: (range: string) => Promise<readonly string[]>,
): Promise<{ ios: boolean; why: string }> {
  const range = diffRange(event, base, head);
  if (range === null) return { ios: true, why: `no base to compare with (event ${event || 'none'})` };
  const hit = firstIosPath(await changedFiles(range));
  return hit === null ? { ios: false, why: 'no iPhone path changed' } : { ios: true, why: hit };
}

/** `git diff --name-only <range>`. Rejects on a missing commit, which fails the job: never a silent `false`. */
async function gitChangedFiles(range: string): Promise<string[]> {
  const out = await run('git', ['diff', '--name-only', range]);
  return out.split('\n').filter((line) => line !== '');
}

/** Decides, then writes `ios=true|false` for the workflow and a line for the job log. */
async function main(): Promise<void> {
  const { ios, why } = await decide(
    process.env.EVENT ?? '',
    process.env.BASE ?? '',
    process.env.HEAD ?? '',
    gitChangedFiles,
  );
  const line = `ios=${String(ios)}\n`;
  const output = process.env.GITHUB_OUTPUT;
  if (output === undefined) process.stdout.write(line);
  else await appendFile(output, line);
  process.stdout.write(`touches the iPhone app: ${String(ios)} (${why})\n`);
}

if (import.meta.main) {
  try {
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    await main();
  } catch (error) {
    // Fail closed: a change check that cannot read the diff must fail both required checks.
    process.stdout.write(
      `::error title=iOS change check::could not tell: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
