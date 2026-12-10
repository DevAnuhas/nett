/**
 * The seal key generator (scripts/auth/apple-seal-keygen.ts, docs/sign-in-providers.md §4.2, §5):
 * the public half becomes a module to commit, the private half a kid → JWK map (the functions'
 * APPLE_TOKEN_SEAL_PRIVATE) written with mode 600 outside any repository, merged with the keys an
 * earlier run wrote so a rotation keeps them. It never prints a private key. Every key and folder
 * here is made for the test.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a throwaway git repository for one refusal
import { spawnSync } from 'node:child_process';
// oxlint-disable-next-line import/no-nodejs-modules -- the script writes files; the tests read them back
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { tmpdir } from 'node:os';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { isSealKid, open, seal } from '../../../server/src/auth/apple-seal.ts';
import type { SealPublicKey } from '../../../server/src/auth/apple-seal.ts';
import {
  assertOutsideRepository,
  generateSealKey,
  mergedPrivateKeys,
  publicModuleSource,
  writeSealKeys,
} from '../../../../scripts/auth/apple-seal-keygen.ts';
import type { WriteSealKeysOptions } from '../../../../scripts/auth/apple-seal-keygen.ts';

const REPO = decodeURIComponent(new URL('../../../../', import.meta.url).pathname).replace(/\/$/u, '');
const NOW = new Date('2026-12-10T05:00:00.000Z');
const CONTEXT = { ownerId: '6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5e6f', clientId: 'com.nettsavings.app' };
const TOKEN = 'r0a1b2c3.0.srzq.SyntheticRefreshToken';

/** A fresh folder outside the repository, removed when the test ends. */
async function scratch(): Promise<string> {
  const made = await mkdtemp(path.join(tmpdir(), 'nett-seal-keygen-'));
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

/** What a synchronous call threw: its message, or 'done'. */
function thrown(work: () => unknown): string {
  try {
    work();
    return 'done';
  } catch (error) {
    return error instanceof Error ? error.message : 'unknown';
  }
}

function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new Error('not an object');
  return Object.fromEntries(Object.entries(value));
}

function jwkOf(value: unknown): JsonWebKey {
  const fields = objectOf(value);
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === 'string'));
}

function parsedMap(text: string): Record<string, JsonWebKey> {
  const value: unknown = JSON.parse(text);
  return Object.fromEntries(Object.entries(objectOf(value)).map(([kid, jwk]) => [kid, jwkOf(jwk)]));
}

async function importedPublicKey(file: string): Promise<SealPublicKey> {
  const loaded: unknown = await import(file);
  const key = objectOf(objectOf(loaded).APPLE_SEAL_PUBLIC_KEY);
  return { kid: String(key.kid), jwk: jwkOf(key.jwk) };
}

async function fileMode(file: string): Promise<number> {
  const info = await stat(file);
  return info.mode % 0o1000;
}

/** A private key path in one scratch folder and a public module path in another. */
async function targets(): Promise<Omit<WriteSealKeysOptions, 'log'>> {
  const secrets = await scratch();
  const repo = await scratch();
  return {
    privatePath: path.join(secrets, 'apple-seal-private.json'),
    publicModulePath: path.join(repo, 'public.ts'),
    repoRoot: REPO,
    now: NOW,
  };
}

function silent(): void {
  // The test reads the files, not the output.
}

describe('generateSealKey', () => {
  it('makes a P-256 pair named by the day and a random suffix, whose halves seal and open', async () => {
    const key = await generateSealKey(NOW);
    expect(key.kid).toMatch(/^20261210-[0-9a-f]{8}$/u);
    expect(isSealKid(key.kid)).toBe(true);
    expect(Object.keys(key.publicJwk).toSorted()).toStrictEqual(['crv', 'kty', 'x', 'y']);
    const envelope = await seal(TOKEN, CONTEXT, key.publicJwk, key.kid);
    await expect(open(envelope, CONTEXT, { [key.kid]: key.privateJwk })).resolves.toBe(TOKEN);
  });

  it('keeps only what opening needs in the private half, and never repeats a key id', async () => {
    const key = await generateSealKey(NOW);
    const next = await generateSealKey(NOW);
    expect(Object.keys(key.privateJwk).toSorted()).toStrictEqual(['crv', 'd', 'kty', 'x', 'y']);
    expect(next.kid).not.toBe(key.kid);
  });
});

describe('publicModuleSource', () => {
  it('writes a module that exports the key id and the public JWK, and nothing private', async () => {
    const key = await generateSealKey(NOW);
    const source = publicModuleSource(key.kid, key.publicJwk);
    expect(source).toContain(`kid: '${key.kid}'`);
    expect(source).not.toContain(String(key.privateJwk.d));
    const file = path.join(await scratch(), 'apple-seal-public.ts');
    await writeFile(file, source);
    await expect(importedPublicKey(file)).resolves.toStrictEqual({ kid: key.kid, jwk: key.publicJwk });
  });

  it('refuses a private key as the public half', async () => {
    const key = await generateSealKey(NOW);
    expect(() => publicModuleSource(key.kid, key.privateJwk)).toThrow(/public/u);
  });
});

describe('mergedPrivateKeys', () => {
  it('starts a map with the new key', async () => {
    const key = await generateSealKey(NOW);
    expect(parsedMap(mergedPrivateKeys(null, key.kid, key.privateJwk))).toStrictEqual({
      [key.kid]: key.privateJwk,
    });
  });

  it('keeps every earlier key beside the new one, so old envelopes still open after a rotation', async () => {
    const old = await generateSealKey(NOW);
    const next = await generateSealKey(NOW);
    const first = mergedPrivateKeys(null, old.kid, old.privateJwk);
    expect(parsedMap(mergedPrivateKeys(first, next.kid, next.privateJwk))).toStrictEqual({
      [old.kid]: old.privateJwk,
      [next.kid]: next.privateJwk,
    });
  });

  it('is one line of JSON, as a secret set from the file needs', async () => {
    const key = await generateSealKey(NOW);
    expect(mergedPrivateKeys(null, key.kid, key.privateJwk).trimEnd()).not.toContain('\n');
  });

  it('refuses to replace a key id already in the map', async () => {
    const key = await generateSealKey(NOW);
    const existing = mergedPrivateKeys(null, key.kid, key.privateJwk);
    expect(() => mergedPrivateKeys(existing, key.kid, key.privateJwk)).toThrow(/already/u);
  });

  it('refuses an existing file that is not a map of P-256 private keys, without quoting it', async () => {
    const key = await generateSealKey(NOW);
    const publicOnly = JSON.stringify({ k1: key.publicJwk });
    const bad = ['not json', '[]', 'null', '{"k1": "text"}', publicOnly, '{"a.b": {}}'];
    const messages = bad.map((text) => thrown(() => mergedPrivateKeys(text, key.kid, key.privateJwk)));
    expect(messages.map((m) => m.startsWith('seal key: the existing'))).toStrictEqual(bad.map(() => true));
    const quoted = messages.filter((m) => [' text', String(key.publicJwk.x)].some((s) => m.includes(s)));
    expect(quoted).toStrictEqual([]);
  });
});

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

describe('writeSealKeys', () => {
  it('writes the private map with mode 600 and the public module, and prints neither key', async () => {
    const target = await targets();
    const lines: string[] = [];
    const written = await writeSealKeys({
      ...target,
      log: (line) => {
        lines.push(line);
      },
    });
    const keys = parsedMap(await readFile(target.privatePath, 'utf8'));
    expect({ mode: await fileMode(target.privatePath), kids: Object.keys(keys) }).toStrictEqual({
      mode: 0o600,
      kids: [written.kid],
    });
    await expect(importedPublicKey(target.publicModulePath)).resolves.toMatchObject({ kid: written.kid });
    const printed = lines.join('\n');
    const leaked = [keys[written.kid]?.d, keys[written.kid]?.x].filter((s) => printed.includes(String(s)));
    expect(leaked).toStrictEqual([]);
    expect(printed).toContain(written.kid);
  });

  it('adds to an existing map on a rotation and points the public module at the new key', async () => {
    const target = await targets();
    const first = await writeSealKeys({ ...target, log: silent });
    const second = await writeSealKeys({ ...target, log: silent });
    const keys = parsedMap(await readFile(target.privatePath, 'utf8'));
    expect(Object.keys(keys).toSorted()).toStrictEqual([first.kid, second.kid].toSorted());
    await expect(importedPublicKey(target.publicModulePath)).resolves.toMatchObject({ kid: second.kid });
    await expect(fileMode(target.privatePath)).resolves.toBe(0o600);
  });

  it('refuses an existing private file others can read, and leaves it and the public module alone', async () => {
    const target = await targets();
    await writeSealKeys({ ...target, log: silent });
    await chmod(target.privatePath, 0o644);
    const read = async (): Promise<string[]> =>
      Promise.all([readFile(target.privatePath, 'utf8'), readFile(target.publicModulePath, 'utf8')]);
    const before = await read();
    await expect(failure(writeSealKeys({ ...target, log: silent }))).resolves.toMatch(/mode 600/u);
    await expect(read()).resolves.toStrictEqual(before);
  });

  it('writes nothing when the private path is inside the repository', async () => {
    const target = await targets();
    const inside = path.join(REPO, 'apple-seal-private.json');
    await expect(failure(writeSealKeys({ ...target, privatePath: inside, log: silent }))).resolves.toMatch(
      /inside a repository/u,
    );
    await expect(failure(stat(inside))).resolves.toMatch(/ENOENT/u);
    await expect(failure(stat(target.publicModulePath))).resolves.toMatch(/ENOENT/u);
  });
});
