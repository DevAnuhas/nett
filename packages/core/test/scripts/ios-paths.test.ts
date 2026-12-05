/**
 * The iOS workflow's change check (D-120): the two required iOS checks run their work only when a
 * change touches the app, and pass in seconds otherwise. A wrong `false` would let an app change
 * merge untested; a check that can't tell must say `true` or fail, never `false`.
 */
import { describe, expect, it } from 'vitest';
import { IOS_PATHS, decide, diffRange, firstIosPath } from '../../../../scripts/ci/ios-paths.ts';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

/** A stand-in for `git diff --name-only` that answers with a fixed list. */
const changed = (list: readonly string[]) => async (): Promise<readonly string[]> => list;

/** A stand-in for `git diff` on a commit the runner doesn't have. */
async function unreadable(): Promise<readonly string[]> {
  throw new Error('fatal: bad revision');
}

describe('which changes touch the iPhone app', () => {
  it('counts anything under a listed folder, and a listed file exactly', () => {
    const app = [
      'apps/ios/Nett/App.swift',
      'packages/app-api/fixtures/get-me.json',
      'packages/core/src/money.ts',
      'apps/web/public/institutions/frimi.png',
      '.github/workflows/ios.yml',
      'scripts/ci/ios-paths.ts',
    ];
    expect(app.map((file) => firstIosPath(['README.md', file]))).toStrictEqual(app);
  });

  it('does not count a neighbour that only shares a prefix with a listed file or folder', () => {
    const neighbours = [
      ['packages/core/src/money.test.ts'],
      ['packages/core/src/moneybox.ts'],
      ['apps/ios-notes.md'],
      ['packages/app-api/src/handler.ts'],
      ['apps/web/src/app/page.tsx', 'docs/DECISIONS.md'],
      [],
    ];
    expect(neighbours.map((files) => firstIosPath(files))).toStrictEqual(neighbours.map(() => null));
  });

  it('lists folders with a trailing slash and files with an extension, nothing in between', () => {
    const files = IOS_PATHS.filter((p) => !p.endsWith('/'));
    expect(files.filter((p) => !/\.[a-z]+$/u.test(p))).toStrictEqual([]);
  });
});

describe('what to compare', () => {
  it('compares a PR from its merge base and a push by what it moved', () => {
    expect([diffRange('pull_request', SHA_A, SHA_B), diffRange('push', SHA_A, SHA_B)]).toStrictEqual([
      `${SHA_A}...${SHA_B}`,
      `${SHA_A}..${SHA_B}`,
    ]);
  });

  it('runs everything when there is nothing safe to compare with', () => {
    const cases: [string, string, string][] = [
      ['workflow_dispatch', SHA_A, SHA_B],
      ['push', '0'.repeat(40), SHA_B],
      ['pull_request', '', SHA_B],
      ['pull_request', SHA_A, ''],
      ['', SHA_A, SHA_B],
    ];
    expect(cases.map(([event, base, head]) => diffRange(event, base, head))).toStrictEqual(
      cases.map(() => null),
    );
  });
});

describe('the answer', () => {
  it('is true for an app change, false for anything else, and true without a base', async () => {
    const answers = await Promise.all([
      decide('pull_request', SHA_A, SHA_B, changed(['apps/ios/x.swift'])),
      decide('pull_request', SHA_A, SHA_B, changed(['docs/ai.md'])),
      decide('workflow_dispatch', SHA_A, SHA_B, changed([])),
    ]);
    expect(answers.map((a) => a.ios)).toStrictEqual([true, false, true]);
  });

  it('never answers false when the diff cannot be read: the error fails the job', async () => {
    await expect(decide('pull_request', SHA_A, SHA_B, unreadable)).rejects.toThrow('bad revision');
  });

  it('asks git for exactly the range it chose', async () => {
    const seen: string[] = [];
    await decide('push', SHA_A, SHA_B, async (range) => {
      seen.push(range);
      return [];
    });
    expect(seen).toStrictEqual([`${SHA_A}..${SHA_B}`]);
  });
});

describe('the workflow', () => {
  it('runs on every PR, and its two required checks always report and depend on the change check', async () => {
    const yml = await repoText('.github/workflows/ios.yml');
    // Every PR: no path filter on the triggers (the change check decides instead).
    expect(yml).toMatch(/^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n/mu);
    expect(yml).not.toMatch(/^ {4}paths:/mu);
    const alwaysReports = ['generated', 'ios-build'].filter((check) =>
      new RegExp(`^ {2}${check}:\\n {4}needs: \\[changes, [a-z-]+\\]\\n {4}if: always\\(\\)\\n`, 'mu').test(
        yml,
      ),
    );
    expect(alwaysReports).toStrictEqual(['generated', 'ios-build']);
    expect(yml).toMatch(/run: bun scripts\/ci\/ios-paths\.ts/u);
  });
});
