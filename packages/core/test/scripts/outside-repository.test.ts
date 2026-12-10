/**
 * Where a script may keep a private key (scripts/auth/outside-repository.ts): never inside this
 * repository or any other git work tree, however the path is spelled and wherever a link leads.
 * Every folder here is made for the test.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a throwaway git repository for one refusal
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- folders and links for the cases
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { assertOutsideRepository } from '../../../../scripts/auth/outside-repository.ts';

const REPO = decodeURIComponent(new URL('../../../../', import.meta.url).pathname).replace(/\/$/u, '');

/** A fresh folder outside the repository, removed when the test ends. */
async function scratch(): Promise<string> {
  const made = await mkdtemp(path.join(tmpdir(), 'nett-key-path-'));
  onTestFinished(async () => rm(made, { recursive: true, force: true }));
  return made;
}

/** What a call ended in: its error message, or 'done'. */
async function failure(pending: Promise<unknown>): Promise<string> {
  try {
    await pending;
    return 'done';
  } catch (error) {
    return error instanceof Error ? error.message : 'unknown';
  }
}

describe('assertOutsideRepository', () => {
  it('allows a path in a folder outside every repository', async () => {
    const dir = await scratch();
    await expect(failure(assertOutsideRepository(path.join(dir, 'keys.json'), REPO))).resolves.toBe('done');
  });

  it('refuses the repository and any path inside it, however it is spelled', async () => {
    const inside = [
      path.join(REPO, 'keys.json'),
      path.join(REPO, 'packages', 'server', 'keys.json'),
      path.join(REPO, 'packages', '..', 'keys.json'),
      path.relative(process.cwd(), path.join(REPO, 'keys.json')),
    ];
    const results = await Promise.all(inside.map(async (p) => failure(assertOutsideRepository(p, REPO))));
    expect(results.map((r) => r.includes('inside a repository'))).toStrictEqual([true, true, true, true]);
  });

  it('refuses a folder that links into the repository', async () => {
    const dir = await scratch();
    await symlink(path.join(REPO, 'packages'), path.join(dir, 'link'));
    await expect(
      failure(assertOutsideRepository(path.join(dir, 'link', 'keys.json'), REPO)),
    ).resolves.toMatch(/inside a repository/u);
  });

  it('refuses a file that links into the repository', async () => {
    const dir = await scratch();
    await symlink(path.join(REPO, 'package.json'), path.join(dir, 'keys.json'));
    await expect(failure(assertOutsideRepository(path.join(dir, 'keys.json'), REPO))).resolves.toMatch(
      /inside a repository/u,
    );
  });

  it('refuses a folder inside any other git work tree', async () => {
    const dir = await scratch();
    // oxlint-disable-next-line node/no-sync -- one short git call to build the fixture
    expect(spawnSync('git', ['init', '-q', dir]).status).toBe(0);
    await mkdir(path.join(dir, 'nested'));
    await expect(
      failure(assertOutsideRepository(path.join(dir, 'nested', 'keys.json'), REPO)),
    ).resolves.toMatch(/inside a repository/u);
  });

  it('refuses a folder that does not exist', async () => {
    const dir = await scratch();
    await expect(
      failure(assertOutsideRepository(path.join(dir, 'missing', 'keys.json'), REPO)),
    ).resolves.toMatch(/folder/u);
  });
});
