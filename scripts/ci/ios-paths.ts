/**
 * Whether a change touches the iPhone app, its fixtures, or the sources they are generated from
 * (D-120). The iOS workflow's `changes` job runs this. The two required iOS checks, `generated` and
 * `ios-build`, run their work only when it answers `ios=true`, and pass on Linux in seconds when it
 * answers `ios=false`, so a PR that doesn't touch the app never waits for a Mac.
 *
 *   EVENT=pull_request BASE=<base sha> HEAD=<head sha> bun scripts/ci/ios-paths.ts
 *   EVENT=push BASE=<before> HEAD=<after> bun scripts/ci/ios-paths.ts
 *   CHANGES=success IOS=false WORK=skipped bun scripts/ci/ios-paths.ts gate   (a required check's verdict)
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
  'packages/core/src/ai-disclosure.ts',
  'packages/core/src/parsers/',
  'packages/core/test/parsers/shortcut-corpus.ts',
  'packages/core/test/fixtures/scenarios/',
  'shortcut/manifest.json',
  'apps/web/public/institutions/',
  '.github/workflows/ios.yml',
  'scripts/ci/ios-paths.ts',
  'scripts/ci/package-ios.py',
  'scripts/ci/select-xcode.sh',
  'scripts/ci/ios-simulators.py',
  'scripts/ci/ios-screens.sh',
  'scripts/shortcut/run.ts', // the change check runs git through it
];

/** The first changed file that is the app's, or null when none is. */
export function firstIosPath(files: readonly string[]): string | null {
  // Lowercased on both sides: a Mac checks out case-insensitively, so `apps/IOS/…` builds as the app's.
  // An extra `true` is always safe.
  return (
    files.find((file) => {
      const name = file.toLowerCase();
      return IOS_PATHS.some((p) =>
        p.endsWith('/') ? name.startsWith(p.toLowerCase()) : name === p.toLowerCase(),
      );
    }) ?? null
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

/**
 * A required iOS check's verdict (`generated`, `ios-build`): it passes only when the change check
 * succeeded and its work either passed (`ios=true`) or was skipped because the change doesn't touch
 * the app (`ios=false`). Anything else fails it: a failed or cancelled change check, a failed,
 * cancelled or missing work job, an empty or misspelled answer.
 */
export function gatePasses(changes: string, ios: string, work: string): boolean {
  if (changes !== 'success') return false;
  if (ios === 'true') return work === 'success';
  if (ios === 'false') return work === 'skipped';
  return false;
}

/** `git diff --name-only <range>`. Rejects on a missing commit, which fails the job: never a silent `false`. */
async function gitChangedFiles(range: string): Promise<string[]> {
  // --no-renames: a file moved out of the app lists its old path too (rename detection would list
  // only the new one). -z: names come unquoted, NUL-separated, so a name git would quote still matches.
  const out = await run('git', ['diff', '--name-only', '--no-renames', '-z', range]);
  return out.split('\0').filter((name) => name !== '');
}

/** Decides, then writes `ios=true|false` for the workflow and a line for the job log. */
async function decideMain(): Promise<void> {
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
  process.stdout.write(`touches the iPhone app: ${String(ios)} (${JSON.stringify(why)})\n`);
}

/** `gate` mode: a required check's verdict from CHANGES, IOS and WORK; exits 1 when it fails. */
function gateMain(): void {
  const changes = process.env.CHANGES ?? '';
  const ios = process.env.IOS ?? '';
  const work = process.env.WORK ?? '';
  const seen = `changes=${JSON.stringify(changes)} ios=${JSON.stringify(ios)} work=${JSON.stringify(work)}`;
  if (gatePasses(changes, ios, work)) {
    process.stdout.write(`passes: ${seen}\n`);
    return;
  }
  process.stdout.write(`::error title=iOS check::fails: ${seen}\n`);
  process.exitCode = 1;
}

if (import.meta.main) {
  try {
    // Exactly two modes. Anything else throws (exit 1): a renamed or misspelled mode must never fall
    // through to the change check, which would answer and exit 0, and so pass a required check.
    const [mode] = process.argv.slice(2);
    if (mode === 'gate') gateMain();
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    else if (mode === undefined) await decideMain();
    else throw new Error(`unknown mode ${JSON.stringify(mode)}: run with no argument, or with \`gate\``);
  } catch (error) {
    // Fail closed: a check that cannot tell must fail both required checks.
    process.stdout.write(
      `::error title=iOS change check::could not tell: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
