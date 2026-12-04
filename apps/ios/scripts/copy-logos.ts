/**
 * Copies the institution logos the web app ships (apps/web/public/institutions/) into the iPhone
 * asset catalog as `Institutions/<code>` image sets (docs/ios/ARCHITECTURE.md §2). Each set is
 * named by the institution CODE from packages/core/src/institutions.ts (read from its `logo`
 * field), so the app looks a logo up with `Image("Institutions/\(code)")`. SVGs become
 * single-scale vectors with "preserves vector representation"; PNGs are copied as they are.
 *
 * Run: bun apps/ios/scripts/copy-logos.ts           (rewrites the folder, drops stale sets)
 *      bun apps/ios/scripts/copy-logos.ts --check   (exits 1 on any drift; CI)
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a Bun build script, never shipped (as root scripts/**)
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import path from 'node:path';
import { INSTITUTIONS } from '../../../packages/core/src/institutions.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const SOURCE_DIR = path.join(ROOT, 'apps/web/public/institutions');
const TARGET_DIR = path.join(ROOT, 'apps/ios/Nett/Resources/Assets.xcassets/Institutions');
const INFO = { author: 'xcode', version: 1 };

interface ExpectedFile {
  /** Path relative to TARGET_DIR. */
  path: string;
  /** Raw bytes for images, a JSON value for Contents.json (compared as JSON, not text). */
  content: Uint8Array | object;
}

function imageSetContents(fileName: string): object {
  const image = { filename: fileName, idiom: 'universal' };
  if (fileName.endsWith('.svg')) {
    return { images: [image], info: INFO, properties: { 'preserves-vector-representation': true } };
  }
  return { images: [image], info: INFO };
}

async function expectedFiles(): Promise<ExpectedFile[]> {
  const files: ExpectedFile[] = [
    { path: 'Contents.json', content: { info: INFO, properties: { 'provides-namespace': true } } },
  ];
  for (const institution of INSTITUTIONS) {
    if (institution.logo === null) continue;
    const ext = path.extname(institution.logo);
    if (ext !== '.svg' && ext !== '.png') {
      throw new Error(`${institution.code}: unsupported logo type ${institution.logo}`);
    }
    const set = `${institution.code}.imageset`;
    // oxlint-disable-next-line no-await-in-loop -- a few dozen small files, order kept for errors
    const bytes = await readFile(path.join(SOURCE_DIR, institution.logo));
    files.push(
      { path: path.join(set, institution.logo), content: new Uint8Array(bytes) },
      { path: path.join(set, 'Contents.json'), content: imageSetContents(institution.logo) },
    );
  }
  return files;
}

function serialise(content: Uint8Array | object): Uint8Array | string {
  return content instanceof Uint8Array ? content : `${JSON.stringify(content, null, 2)}\n`;
}

async function listTree(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .toSorted();
}

function sameContent(actual: Buffer, expected: Uint8Array | object): boolean {
  if (expected instanceof Uint8Array) return Buffer.compare(actual, expected) === 0;
  try {
    return JSON.stringify(JSON.parse(actual.toString('utf8'))) === JSON.stringify(expected);
  } catch {
    return false;
  }
}

async function check(expected: readonly ExpectedFile[]): Promise<string[]> {
  const problems: string[] = [];
  const onDisk = new Set(await listTree(TARGET_DIR));
  for (const file of expected) {
    if (!onDisk.has(file.path)) {
      problems.push(`missing ${file.path}`);
      continue;
    }
    onDisk.delete(file.path);
    // oxlint-disable-next-line no-await-in-loop -- sequential keeps the report in catalogue order
    const actual = await readFile(path.join(TARGET_DIR, file.path));
    if (!sameContent(actual, file.content)) problems.push(`differs ${file.path}`);
  }
  for (const extra of onDisk) problems.push(`stale ${extra}`);
  return problems;
}

async function write(expected: readonly ExpectedFile[]): Promise<void> {
  await rm(TARGET_DIR, { recursive: true, force: true });
  for (const file of expected) {
    const target = path.join(TARGET_DIR, file.path);
    // oxlint-disable-next-line no-await-in-loop -- directories must exist before their files
    await mkdir(path.dirname(target), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- see above
    await writeFile(target, serialise(file.content));
  }
}

async function main(): Promise<void> {
  const expected = await expectedFiles();
  const sets = expected.filter((file) => file.path.endsWith('.json')).length - 1;
  if (process.argv.includes('--check')) {
    const problems = await check(expected);
    if (problems.length > 0) {
      process.stderr.write(
        `copy-logos: the asset catalog drifted from institutions.ts:\n  ${problems.join('\n  ')}\n` +
          'Run: bun apps/ios/scripts/copy-logos.ts\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`copy-logos: ${sets} logo sets match institutions.ts\n`);
    return;
  }
  await write(expected);
  process.stdout.write(`copy-logos: wrote ${sets} logo sets to ${path.relative(ROOT, TARGET_DIR)}\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a standalone Bun entry point, never require()d
await main();
