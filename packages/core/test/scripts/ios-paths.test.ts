/**
 * The iOS workflow's change check (D-120): the two required iOS checks run their work only when a
 * change touches the app, and pass in seconds otherwise. A wrong `false` would let an app change
 * merge untested; a check that can't tell must say `true` or fail, never `false`.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- runs git and the script in child processes, as the workflow does
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- a throwaway git repository for the script tests
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IOS_PATHS, decide, diffRange, firstIosPath, gatePasses } from '../../../../scripts/ci/ios-paths.ts';
import { repoText } from '../../../../scripts/ci/e2e-settings.ts';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SCRIPT = decodeURIComponent(new URL('../../../../scripts/ci/ios-paths.ts', import.meta.url).pathname);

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

  it('matches without case, as a Mac checks the repository out', () => {
    expect(firstIosPath(['APPS/IOS/NettKit/Sources/X.swift', 'Packages/Core/src/Money.ts'])).toBe(
      'APPS/IOS/NettKit/Sources/X.swift',
    );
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

describe("a required check's verdict", () => {
  const RESULTS = ['success', 'failure', 'cancelled', 'skipped', ''];
  const ANSWERS = ['true', 'false', '', 'True', 'yes'];

  it('passes only for a ran-and-passed app change, or a skipped change outside the app', () => {
    const passing = RESULTS.flatMap((changes) =>
      ANSWERS.flatMap((ios) =>
        RESULTS.filter((work) => gatePasses(changes, ios, work)).map((work) => `${changes}/${ios}/${work}`),
      ),
    );
    expect(passing).toStrictEqual(['success/true/success', 'success/false/skipped']);
  });

  it('fails when the change check failed, whatever the work says', () => {
    expect(['success', 'skipped'].map((work) => gatePasses('failure', 'false', work))).toStrictEqual([
      false,
      false,
    ]);
  });
});

/** A required check's job: always reports, depends on the change check and its own work job, runs the gate. */
function gateJob(check: string, work: string): RegExp {
  return new RegExp(
    `^ {2}${check}:\\n {4}needs: \\[changes, ${work}\\]\\n {4}if: always\\(\\)\\n[\\s\\S]*?` +
      `WORK: \\$\\{\\{ needs\\.${work}\\.result \\}\\}\\n {8}run: bun scripts/ci/ios-paths\\.ts gate\\n`,
    'mu',
  );
}

/** A work job: runs only when the change check says the app is touched. */
function workJob(id: string, needs = 'changes'): RegExp {
  return new RegExp(
    `^ {2}${id}:\\n(?: {4}name: [^\\n]+\\n)? {4}needs: ${needs}\\n {4}if: needs\\.changes\\.outputs\\.ios == 'true'\\n`,
    'mu',
  );
}

describe('the workflow', () => {
  it('runs on every PR, push to main, and merge queue entry, with no path filter', async () => {
    const yml = await repoText('.github/workflows/ios.yml');
    expect(yml).toMatch(/^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n {2}merge_group:/mu);
    expect(yml).not.toMatch(/^ {4}paths:/mu);
  });

  it('gives each required check its own work job, always reports it, and judges it with the gate', async () => {
    const yml = await repoText('.github/workflows/ios.yml');
    expect([
      gateJob('generated', 'generated-checks').test(yml),
      gateJob('ios-build', 'build').test(yml),
    ]).toStrictEqual([true, true]);
  });

  it('runs the work only for an app change, and never lets a work job pass by ignoring its failure', async () => {
    const yml = await repoText('.github/workflows/ios.yml');
    expect([
      workJob('generated-checks').test(yml),
      workJob('build', String.raw`\[changes, generated-checks\]`).test(yml),
    ]).toStrictEqual([true, true]);
    expect(yml).not.toMatch(/continue-on-error/u);
  });
});

/** `bun scripts/ci/ios-paths.ts <args>` with only these results in its environment; its exit code. */
function runGate(args: string[], results: Record<string, string>): number | null {
  // oxlint-disable-next-line node/no-sync -- one short child process per case; the exit code is the point
  return spawnSync('bun', [SCRIPT, ...args], { env: { PATH: process.env.PATH ?? '', ...results } }).status;
}

describe("a required check's verdict, run as the workflow runs it", () => {
  const FAILED_BUILD = { CHANGES: 'success', IOS: 'true', WORK: 'failure' };

  it('exits 0 only when the gate passes, reading CHANGES, IOS and WORK', () => {
    const cases: [Record<string, string>, number][] = [
      [{ CHANGES: 'success', IOS: 'true', WORK: 'success' }, 0],
      [{ CHANGES: 'success', IOS: 'false', WORK: 'skipped' }, 0],
      [FAILED_BUILD, 1],
      [{ CHANGES: 'success', IOS: 'true', WORK: 'cancelled' }, 1],
      [{ CHANGES: 'failure', IOS: '', WORK: 'skipped' }, 1],
      [{}, 1],
    ];
    expect(cases.map(([results]) => runGate(['gate'], results))).toStrictEqual(cases.map(([, code]) => code));
  });

  it('fails for a mode it does not know, so a renamed mode can never pass a required check', () => {
    expect([runGate(['Gate'], FAILED_BUILD), runGate(['verdict'], FAILED_BUILD)]).toStrictEqual([1, 1]);
  });
});

/** The paths a job's sparse checkout lists, or null when the job checks out everything. */
function sparsePaths(job: string): string[] | null {
  const list = /sparse-checkout: \|\n(?<list>(?: {12}\S+\n)+)/u.exec(job)?.groups?.list;
  return list === undefined ? null : list.trim().split(/\s+/u);
}

/** The repo paths a script's relative imports point at, resolved from the script's folder. */
function relativeImports(script: string, folder: string): string[] {
  return [...script.matchAll(/from '(?<spec>\.\.?\/[^']+)'/gu)].map((m) =>
    path.posix.normalize(path.posix.join(folder, m.groups?.spec ?? '')),
  );
}

/** Each job of the workflow by id, with its text. */
function jobs(yml: string): Map<string, string> {
  const body = yml.slice(yml.indexOf('\njobs:\n'));
  const parts = body.split(/\n(?= {2}[a-z0-9_-]+:\n)/u).slice(1);
  return new Map(parts.map((part) => [part.slice(2, part.indexOf(':')), part]));
}

describe('the sparse checkouts', () => {
  it("give every job that runs the change script the script, everything it imports, and Bun's version", async () => {
    const [yml, script] = await Promise.all([
      repoText('.github/workflows/ios.yml'),
      repoText('scripts/ci/ios-paths.ts'),
    ]);
    const imports = relativeImports(script, 'scripts/ci');
    // `/package.json` is anchored: in non-cone mode a bare `package.json` matches every one in the repo.
    const needed = ['scripts/ci/ios-paths.ts', ...imports, '/package.json'].toSorted();
    const runners = [...jobs(yml)].filter(([, text]) => text.includes('run: bun scripts/ci/ios-paths.ts'));
    expect(runners.map(([id]) => id).toSorted()).toStrictEqual(['changes', 'generated', 'ios-build']);
    expect(runners.map(([id, text]) => [id, sparsePaths(text)?.toSorted()])).toStrictEqual(
      runners.map(([id]) => [id, needed]),
    );
  });

  it('list exact paths (cone mode off), and the change check keeps the full history it diffs', async () => {
    const all = jobs(await repoText('.github/workflows/ios.yml'));
    const sparse = [...all].filter(([, text]) => sparsePaths(text) !== null).map(([id]) => id);
    expect(sparse.toSorted()).toStrictEqual(['changes', 'generated', 'ios-build']);
    expect(sparse.map((id) => all.get(id)?.includes('sparse-checkout-cone-mode: false'))).toStrictEqual([
      true,
      true,
      true,
    ]);
    expect(all.get('changes')).toMatch(/\n {10}fetch-depth: 0\n/u);
  });

  it('reads a job whose id has digits or an underscore', () => {
    const yml = 'on: push\njobs:\n  build_2:\n    steps: []\n  e2e-3:\n    steps: []\n';
    expect([...jobs(yml).keys()]).toStrictEqual(['build_2', 'e2e-3']);
  });
});

describe('the change check against a real repository', () => {
  const isolated = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const shas = {
    base: '',
    movedOutOfApp: '',
    movedLogo: '',
    nonAsciiName: '',
    docsOnly: '',
    deleted: '',
    modeOnly: '',
  };
  let repo = '';

  function git(...args: string[]): string {
    // oxlint-disable-next-line node/no-sync -- a few short git calls to build the fixture
    const result = spawnSync(
      'git',
      [
        '-c',
        'user.name=Jane Doe',
        '-c',
        'user.email=jane@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', ...isolated } },
    );
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  }

  async function put(file: string, text: string): Promise<void> {
    await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
    await writeFile(path.join(repo, file), text);
  }

  /** One commit on top of the base commit, made by `edit`; returns its SHA. */
  async function changeFromBase(name: string, edit: () => Promise<void>): Promise<string> {
    git('checkout', '-q', '-b', name, shas.base);
    await edit();
    git('add', '-A');
    git('commit', '-q', '-m', name);
    return git('rev-parse', 'HEAD');
  }

  /** Runs the script as the workflow's `changes` job does: bun, inside the checkout, input in env only. */
  function runCheck(env: Record<string, string>): { status: number | null; lines: string[] } {
    // oxlint-disable-next-line node/no-sync -- one short child process per test; the exit code is the point
    const result = spawnSync('bun', [SCRIPT], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? '', ...isolated, ...env },
      encoding: 'utf8',
    });
    return { status: result.status, lines: result.stdout.split('\n').filter((line) => line !== '') };
  }

  beforeAll(async () => {
    repo = await mkdtemp(path.join(tmpdir(), 'nett-ios-paths-'));
    git('init', '-q', '-b', 'main');
    await put('apps/ios/Nett/Feature.swift', 'struct Feature {}\n');
    await put('apps/web/public/institutions/example-bank.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
    await put('docs/notes.md', 'Notes.\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'start');
    shas.base = git('rev-parse', 'HEAD');
    shas.movedOutOfApp = await changeFromBase('moved-out-of-app', async () => {
      await mkdir(path.join(repo, 'docs/attic'), { recursive: true });
      git('mv', 'apps/ios/Nett/Feature.swift', 'docs/attic/Feature.swift');
    });
    shas.movedLogo = await changeFromBase('moved-logo', async () => {
      await mkdir(path.join(repo, 'apps/web/public/logos'), { recursive: true });
      git('mv', 'apps/web/public/institutions/example-bank.svg', 'apps/web/public/logos/example-bank.svg');
    });
    shas.nonAsciiName = await changeFromBase('non-ascii-name', async () => {
      await put('apps/ios/Nett/Café.swift', 'struct Cafe {}\n');
    });
    shas.docsOnly = await changeFromBase('docs-only', async () => {
      await put('docs/notes.md', 'Notes, revised.\n');
    });
    shas.deleted = await changeFromBase('deleted', async () => {
      git('rm', '-q', 'apps/ios/Nett/Feature.swift');
    });
    shas.modeOnly = await changeFromBase('mode-only', async () => {
      await chmod(path.join(repo, 'apps/ios/Nett/Feature.swift'), 0o755);
    });
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('says true when a file moves out of the app: the old path is an app change too', () => {
    const answers = [shas.movedOutOfApp, shas.movedLogo].flatMap((head) =>
      ['pull_request', 'push'].map((event) => runCheck({ EVENT: event, BASE: shas.base, HEAD: head })),
    );
    expect(answers.map(({ status, lines }) => ({ status, answer: lines.at(0) }))).toStrictEqual(
      answers.map(() => ({ status: 0, answer: 'ios=true' })),
    );
  });

  it('says true for an app file whose name git would quote', () => {
    const { status, lines } = runCheck({ EVENT: 'pull_request', BASE: shas.base, HEAD: shas.nonAsciiName });
    expect({ status, answer: lines.at(0) }).toStrictEqual({ status: 0, answer: 'ios=true' });
  });

  it('says true for a deleted app file and for an app file whose mode alone changed', () => {
    const answers = [shas.deleted, shas.modeOnly].map((head) =>
      runCheck({ EVENT: 'pull_request', BASE: shas.base, HEAD: head }),
    );
    expect(answers.map(({ status, lines }) => ({ status, answer: lines.at(0) }))).toStrictEqual([
      { status: 0, answer: 'ios=true' },
      { status: 0, answer: 'ios=true' },
    ]);
  });

  it('says false for a change outside the app', () => {
    const { status, lines } = runCheck({ EVENT: 'pull_request', BASE: shas.base, HEAD: shas.docsOnly });
    expect({ status, answer: lines.at(0) }).toStrictEqual({ status: 0, answer: 'ios=false' });
  });

  it('fails without an answer when a commit is missing', () => {
    const { status, lines } = runCheck({ EVENT: 'pull_request', BASE: 'c'.repeat(40), HEAD: shas.docsOnly });
    expect(status).toBe(1);
    expect(lines.filter((line) => line.startsWith('ios='))).toStrictEqual([]);
    expect(lines.at(-1)).toMatch(/^::error title=iOS change check::could not tell: /u);
  });
});
