/**
 * CI runs on the Node that .nvmrc pins, and that pin and the running Node satisfy package.json's
 * engines.node (scripts/ci/node-version.ts; the setup action runs it after actions/setup-node).
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the repo's own .nvmrc and package.json
import { readFileSync } from 'node:fs';
// oxlint-disable-next-line import/no-nodejs-modules -- a real directory symlink on disk, for isEntry's own realpath
import { mkdir, mkdtemp, realpath as realPathOnDisk, rm, symlink, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- the temp directory the symlink lives in
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- builds the paths Node would be given
import path from 'node:path';
// oxlint-disable-next-line import/no-nodejs-modules -- builds a file URL the way Node gives a module one
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enginesNode, isEntry, nodeProblems, runIfEntry } from '../../../../scripts/ci/node-version.ts';

const PINNED = { engines: '>=24', pin: '24.22.3', running: '24.22.3', ci: true };

describe('nodeProblems', () => {
  it('passes the pinned Node in CI', () => {
    expect(nodeProblems(PINNED)).toStrictEqual([]);
  });

  it('fails a Node below engines, as the runner image’s own Node (no Promise.try)', () => {
    expect(nodeProblems({ ...PINNED, running: '22.9.0', ci: false })).toStrictEqual([
      'Node 22.9.0 is below engines >=24',
    ]);
  });

  it('fails a pin below engines, and a pin that is not one exact version', () => {
    expect([
      nodeProblems({ ...PINNED, pin: '22.21.1', ci: false }),
      nodeProblems({ ...PINNED, pin: '24', ci: false }),
    ]).toStrictEqual([
      ['.nvmrc pins 22.21.1, below engines >=24'],
      ['.nvmrc "24" is not one exact version (major.minor.patch)'],
    ]);
  });

  it('in CI, fails a Node other than the pin: setup-node did not take', () => {
    expect(nodeProblems({ ...PINNED, running: '24.11.1' })).toStrictEqual([
      'CI runs Node 24.11.1, not the 24.22.3 that .nvmrc pins',
    ]);
  });

  it('outside CI, passes any Node at or above engines (a newer one on a laptop)', () => {
    expect(nodeProblems({ ...PINNED, running: '26.8.1', ci: false })).toStrictEqual([]);
  });

  it('compares each part as a number: 24.10.0 is above 24.9.0', () => {
    expect(
      nodeProblems({ engines: '>=24.9.0', pin: '24.22.3', running: '24.10.0', ci: false }),
    ).toStrictEqual([]);
  });

  it('refuses an engines range it cannot read, rather than passing it', () => {
    expect(nodeProblems({ ...PINNED, engines: '^24' })).toStrictEqual([
      'engines.node "^24" is not ">=<version>", the one form this reads',
    ]);
  });
});

describe('enginesNode', () => {
  it('reads engines.node, and gives "" when the manifest has none', () => {
    expect([
      enginesNode({ engines: { node: '>=24' } }),
      enginesNode({ engines: {} }),
      enginesNode({}),
      enginesNode(null),
    ]).toStrictEqual(['>=24', '', '', '']);
  });
});

describe('the repo’s own pin', () => {
  it('is one exact version that satisfies engines, and passes as the Node CI runs', () => {
    // oxlint-disable-next-line node/no-sync -- a test reading two small repo files
    const pin = readFileSync(new URL('../../../../.nvmrc', import.meta.url), 'utf8').trim();
    // oxlint-disable-next-line node/no-sync -- see above
    const packageJson = readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8');
    const manifest: unknown = JSON.parse(packageJson);
    expect(nodeProblems({ engines: enginesNode(manifest), pin, running: pin, ci: true })).toStrictEqual([]);
  });
});

describe('isEntry', () => {
  const file = '/repo/scripts/ci/node-version.ts';
  const url = pathToFileURL(file).href;
  // The paths here are made up, so realpath is too: a directory symlink /repo/link → /repo/scripts/ci,
  // macOS's /tmp → /private/tmp, and every other path its own real path.
  const links = new Map([
    ['/repo/link/', '/repo/scripts/ci/'],
    ['/tmp/', '/private/tmp/'],
  ]);
  const realpath = (target: string): string => {
    for (const [link, real] of links) if (target.startsWith(link)) return real + target.slice(link.length);
    return target;
  };

  it('runs the check when Node has no import.meta.main (23.6 to 23.11, 24.0 to 24.1) and was given this file', () => {
    expect([
      isEntry(undefined, url, file, realpath),
      isEntry(undefined, url, '/repo/scripts/ci/../ci/node-version.ts', realpath),
    ]).toStrictEqual([true, true]);
  });

  it('does not run it when another file was given, or none', () => {
    expect([
      isEntry(undefined, url, '/repo/scripts/ci/other.ts', realpath),
      isEntry(undefined, url, undefined, realpath),
    ]).toStrictEqual([false, false]);
  });

  it('takes import.meta.main where Node has it', () => {
    expect([isEntry(true, url, '/elsewhere.ts'), isEntry(false, url, file)]).toStrictEqual([true, false]);
  });

  describe('through a symlink, which Node resolves in the module URL but not in the script path', () => {
    it('runs the check when the script was given through a symlinked directory or /tmp', () => {
      const inTmp = pathToFileURL('/private/tmp/nett/scripts/ci/node-version.ts').href;
      expect([
        isEntry(undefined, url, '/repo/link/node-version.ts', realpath),
        isEntry(undefined, inTmp, '/tmp/nett/scripts/ci/node-version.ts', realpath),
      ]).toStrictEqual([true, true]);
    });

    it('runs it when Node kept the symlink in the module URL (--preserve-symlinks-main)', () => {
      const linked = pathToFileURL('/repo/link/node-version.ts').href;
      expect(isEntry(undefined, linked, file, realpath)).toBe(true);
    });

    it('does not run it for another file behind the same symlink', () => {
      expect(isEntry(undefined, url, '/repo/link/other.ts', realpath)).toBe(false);
    });

    it('fails, never passes, when a path cannot be resolved', () => {
      expect(() =>
        isEntry(undefined, url, file, (target) => {
          throw new Error(`ENOENT: no such file or directory, realpath '${target}'`);
        }),
      ).toThrow('ENOENT');
    });
  });
});

describe('isEntry on disk, with its own realpath', () => {
  // dir/real/node-version.ts and dir/real/other.ts, and dir/link → dir/real. On macOS the temp
  // directory itself sits behind a symlink too (/var → /private/var).
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nett-node-version-'));
    await mkdir(path.join(dir, 'real'));
    await writeFile(path.join(dir, 'real', 'node-version.ts'), '');
    await writeFile(path.join(dir, 'real', 'other.ts'), '');
    await symlink(path.join(dir, 'real'), path.join(dir, 'link'), 'dir');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** The module's URL as Node gives it: its real path, symlinks resolved. */
  async function moduleUrl(): Promise<string> {
    return pathToFileURL(await realPathOnDisk(path.join(dir, 'real', 'node-version.ts'))).href;
  }

  it('runs the check for this file given through a symlinked directory, or by its unresolved path', async () => {
    const url = await moduleUrl();
    expect([
      isEntry(undefined, url, path.join(dir, 'link', 'node-version.ts')),
      isEntry(undefined, url, path.join(dir, 'real', 'node-version.ts')),
    ]).toStrictEqual([true, true]);
  });

  it('does not run it for another file behind the same symlink', async () => {
    expect(isEntry(undefined, await moduleUrl(), path.join(dir, 'link', 'other.ts'))).toBe(false);
  });

  it('throws for a script that is not there, rather than deciding', async () => {
    const url = await moduleUrl();
    expect(() => isEntry(undefined, url, path.join(dir, 'link', 'gone.ts'))).toThrow('ENOENT');
  });
});

/** runIfEntry with a check that notes it ran, and the lines it writes. */
async function run(entry: () => boolean, check: () => Promise<number>) {
  const lines: string[] = [];
  let checked = false;
  const code = await runIfEntry(
    entry,
    async () => {
      checked = true;
      return check();
    },
    (line) => {
      lines.push(line);
    },
  );
  return { code, lines, checked };
}

describe('runIfEntry', () => {
  const ENOENT = "ENOENT: no such file or directory, realpath '/repo/gone.ts'";

  it('annotates a failure to decide whether to run, and fails, without running the check', async () => {
    const result = await run(
      () => {
        throw new Error(ENOENT);
      },
      async () => 0,
    );
    expect(result).toStrictEqual({
      code: 1,
      lines: [`::error title=Node version::could not check: ${ENOENT}`],
      checked: false,
    });
  });

  it('annotates a failure in the check, and fails', async () => {
    const result = await run(
      () => true,
      async () => {
        throw new Error('Unexpected end of JSON input');
      },
    );
    expect(result).toStrictEqual({
      code: 1,
      lines: ['::error title=Node version::could not check: Unexpected end of JSON input'],
      checked: true,
    });
  });

  it('annotates what was thrown when it is not an Error', async () => {
    const result = await run(
      () => {
        // oxlint-disable-next-line no-throw-literal, typescript/only-throw-error -- what a dependency could throw
        throw 'stopped';
      },
      async () => 0,
    );
    expect(result.lines).toStrictEqual(['::error title=Node version::could not check: stopped']);
  });

  it('does nothing when the module was only imported', async () => {
    await expect(
      run(
        () => false,
        async () => 0,
      ),
    ).resolves.toStrictEqual({
      code: undefined,
      lines: [],
      checked: false,
    });
  });

  it("returns the check's own exit code", async () => {
    const passed = await run(
      () => true,
      async () => 0,
    );
    const failed = await run(
      () => true,
      async () => 1,
    );
    expect([passed.code, failed.code]).toStrictEqual([0, 1]);
  });
});
