/**
 * Makes a key pair for sealing Sign in with Apple refresh tokens (docs/sign-in-providers.md §4.2,
 * §5; D-186):
 *
 *   bun scripts/auth/apple-seal-keygen.ts <private key file outside the repository>
 *
 * - The public half becomes `packages/server/src/auth/apple-seal-public.ts`, with its key id: commit
 *   it. It is public by nature: anyone may seal, nobody can open with it.
 * - The private half is added to a kid → JWK map at the path given, the shape of the functions'
 *   secret APPLE_TOKEN_SEAL_PRIVATE, written with mode 600. A file already there is kept and added
 *   to (a rotation keeps old keys until no row needs them), refused if others can read it. Any path
 *   inside this repository, or inside any other git work tree, is refused.
 *
 * It never prints a private key, and its errors never quote one.
 */
import { execFileSync } from 'node:child_process';
import { chmod, lstat, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isSealKid } from '../../packages/server/src/auth/apple-seal.ts';

const REPO_ROOT = decodeURIComponent(new URL('../../', import.meta.url).pathname);
const PUBLIC_MODULE = 'packages/server/src/auth/apple-seal-public.ts';
const SECRET_NAME = 'APPLE_TOKEN_SEAL_PRIVATE';
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export interface SealKey {
  kid: string;
  /** kty, crv, x, y. */
  publicJwk: JsonWebKey;
  /** kty, crv, x, y, d. */
  privateJwk: JsonWebKey;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function stringPart(jwk: JsonWebKey, name: 'x' | 'y' | 'd'): string {
  const value = jwk[name];
  if (typeof value !== 'string' || value === '') throw new Error(`seal key: the JWK has no ${name}`);
  return value;
}

/** A new P-256 pair, named `<yyyymmdd>-<8 random hex>` so rotations never reuse a name. */
export async function generateSealKey(now: Date): Promise<SealKey> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const exported = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const day = now.toISOString().slice(0, 10).replaceAll('-', '');
  const kid = `${day}-${hex(crypto.getRandomValues(new Uint8Array(4)))}`;
  const publicJwk = { kty: 'EC', crv: 'P-256', x: stringPart(exported, 'x'), y: stringPart(exported, 'y') };
  return { kid, publicJwk, privateJwk: { ...publicJwk, d: stringPart(exported, 'd') } };
}

/** The committed module: the key id and the public JWK, nothing else. */
export function publicModuleSource(kid: string, publicJwk: JsonWebKey): string {
  if (publicJwk.d !== undefined) throw new Error('seal key: expected the public half, got a private key');
  if (!isSealKid(kid)) throw new Error('seal key: the key id is not one');
  const x = stringPart(publicJwk, 'x');
  const y = stringPart(publicJwk, 'y');
  return `/**
 * The public half of the key that seals Sign in with Apple refresh tokens (docs/sign-in-providers.md
 * §4.2, D-186). Public by nature: anyone may seal with it; only the Supabase functions can open
 * (${SECRET_NAME}). Written by scripts/auth/apple-seal-keygen.ts: a rotation replaces it with a new
 * key id, and the functions keep the old private key until no stored token needs it.
 */
import type { SealPublicKey } from './apple-seal.ts';

export const APPLE_SEAL_PUBLIC_KEY: SealPublicKey = {
  kid: '${kid}',
  jwk: {
    kty: 'EC',
    crv: 'P-256',
    x: '${x}',
    y: '${y}',
  },
};
`;
}

function isPrivateJwk(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const jwk: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  return (
    jwk.kty === 'EC' &&
    jwk.crv === 'P-256' &&
    ['x', 'y', 'd'].every((name) => typeof jwk[name] === 'string' && jwk[name] !== '')
  );
}

/** JSON text as a value; an error that never quotes the text. */
function parsedJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    throw new Error('seal key: the existing private key file is not JSON');
  }
}

/** The existing file's kid → P-256 private JWK map (null: no file yet, an empty map). */
function privateKeyMap(existing: string | null): Record<string, unknown> {
  if (existing === null) return {};
  const parsed = parsedJson(existing);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('seal key: the existing private key file is not a map of key ids');
  }
  const keys: Record<string, unknown> = Object.fromEntries(Object.entries(parsed));
  if (!Object.entries(keys).every(([id, jwk]) => isSealKid(id) && isPrivateJwk(jwk))) {
    throw new Error('seal key: the existing file holds entries that are not P-256 private keys');
  }
  return keys;
}

/**
 * The private map with the new key added, as one line of JSON. `existing` is what the file holds
 * (null: none yet); it must be a kid → P-256 private JWK map, and keeps every key it has.
 */
export function mergedPrivateKeys(existing: string | null, kid: string, privateJwk: JsonWebKey): string {
  const keys = privateKeyMap(existing);
  if (Object.hasOwn(keys, kid)) throw new Error('seal key: that key id is already in the file');
  if (!isPrivateJwk(privateJwk)) throw new Error('seal key: the new key is not a P-256 private key');
  return `${JSON.stringify({ ...keys, [kid]: privateJwk })}\n`;
}

function isInside(target: string, root: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function insideGitWorkTree(dir: string): boolean {
  try {
    // No shell: the folder is one argument.
    // oxlint-disable-next-line node/no-sync -- one git call in a CLI entry point
    const answer = execFileSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return answer.trim() === 'true';
  } catch {
    // Not a work tree: git exits non-zero there.
    return false;
  }
}

/**
 * Refuses a private key path inside `repoRoot` or any git work tree, following links: the folder
 * must exist, and a file already there must not lead back into a repository either.
 */
export async function assertOutsideRepository(target: string, repoRoot: string): Promise<void> {
  const absolute = path.resolve(target);
  const dir = await realpath(path.dirname(absolute)).catch(() => null);
  if (dir === null) throw new Error('seal key: the private key file’s folder does not exist');
  const root = await realpath(repoRoot);
  const linked = await realpath(absolute).catch(() => null);
  const places = [path.join(dir, path.basename(absolute)), ...(linked === null ? [] : [linked])];
  const inside = places.some((place) => isInside(place, root));
  if (inside || insideGitWorkTree(dir)) {
    throw new Error(
      'seal key: refusing a private key path inside a repository; pick one such as ~/.config/…',
    );
  }
}

/** The existing private file's text, or null; refused when it is not a plain file only its owner reads. */
async function existingPrivateKeys(file: string): Promise<string | null> {
  const info = await lstat(file).catch(() => null);
  if (info === null) return null;
  if (!info.isFile()) throw new Error('seal key: the private key path exists and is not a plain file');
  if (info.mode % 0o100 !== 0) throw new Error('seal key: the existing private key file must be mode 600');
  return readFile(file, 'utf8');
}

/** Writes `text` to `file` with mode 600, through a new file renamed over it (never half-written). */
async function writePrivate(file: string, text: string): Promise<void> {
  const temporary = `${file}.${hex(crypto.getRandomValues(new Uint8Array(6)))}.tmp`;
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await chmod(temporary, 0o600);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export interface WriteSealKeysOptions {
  privatePath: string;
  publicModulePath: string;
  repoRoot: string;
  now: Date;
  /** One line of output (never a key). */
  log: (line: string) => void;
}

/** Makes a pair, adds the private half to the map and writes the public module. */
export async function writeSealKeys(opts: WriteSealKeysOptions): Promise<{ kid: string }> {
  await assertOutsideRepository(opts.privatePath, opts.repoRoot);
  const existing = await existingPrivateKeys(opts.privatePath);
  const key = await generateSealKey(opts.now);
  const merged = mergedPrivateKeys(existing, key.kid, key.privateJwk);
  const source = publicModuleSource(key.kid, key.publicJwk);
  // The private half first: a public key whose private half was never kept would seal tokens no one can open.
  await writePrivate(opts.privatePath, merged);
  await writeFile(opts.publicModulePath, source, 'utf8');
  const count = Object.keys(privateKeyMap(merged)).length;
  const { size } = await stat(opts.privatePath);
  opts.log(`New seal key ${key.kid}.`);
  opts.log(`Public half: ${opts.publicModulePath} (commit it).`);
  opts.log(
    `Private half: ${opts.privatePath} (mode 600, ${count} key${count === 1 ? '' : 's'}, ${size} bytes).`,
  );
  opts.log(`Set it on the functions (the value stays out of your shell history):`);
  opts.log(`  supabase secrets set "${SECRET_NAME}=$(cat '${opts.privatePath}')"`);
  return { kid: key.kid };
}

async function main(args: readonly string[]): Promise<void> {
  const [privatePath, ...rest] = args;
  if (privatePath === undefined || rest.length > 0) {
    throw new Error('usage: bun scripts/auth/apple-seal-keygen.ts <private key file outside the repository>');
  }
  await writeSealKeys({
    privatePath,
    publicModulePath: path.join(REPO_ROOT, PUBLIC_MODULE),
    repoRoot: REPO_ROOT,
    now: new Date(),
    log: (line) => {
      process.stdout.write(`${line}\n`);
    },
  });
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main(process.argv.slice(2));
}
