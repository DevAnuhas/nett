/**
 * Builds the "nett" iPhone Shortcut (docs/shortcut.md): the workflow plist (binary, via plutil)
 * and its signed copy (shortcuts sign --mode anyone). macOS only.
 *
 *   bun scripts/shortcut/generate.ts --url <ingest URL> --version <n>
 *       writes shortcut/nett.unsigned.shortcut, apps/web/public/shortcuts/nett-v<n>.shortcut and
 *       shortcut/manifest.json: the files the web app serves. Bump the version on any change.
 *   bun scripts/shortcut/generate.ts --url <ingest URL> --version <n> --out <dir>
 *       writes <dir>/nett.unsigned.shortcut and <dir>/nett.shortcut only (local verification
 *       builds); nothing in the repo changes.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SHORTCUT_PATTERNS } from '../../packages/core/src/parsers/shortcut.ts';
import { MANIFEST_PATH, REPO_ROOT, UNSIGNED_PATH, canonicalJson, sha256Hex, signedPath } from './files.ts';
import type { ShortcutManifest } from './files.ts';
import { run } from './run.ts';
import { openSignedShortcut } from './signing.ts';
import { buildNettShortcut, shippedUrlProblem } from './workflow.ts';
import type { ShortcutInputs } from './workflow.ts';

interface Build {
  unsigned: string;
  signed: string;
}

/** Writes the binary plist to `unsigned` and its signed copy to `signed`. */
async function build(inputs: ShortcutInputs, target: Build): Promise<string> {
  const workflow = buildNettShortcut(inputs);
  const scratch = await mkdtemp(path.join(tmpdir(), 'nett-shortcut-'));
  try {
    const json = path.join(scratch, 'nett.json');
    await writeFile(json, JSON.stringify(workflow));
    await mkdir(path.dirname(target.unsigned), { recursive: true });
    await mkdir(path.dirname(target.signed), { recursive: true });
    await run('plutil', ['-convert', 'binary1', '-o', target.unsigned, json]);
    await run('shortcuts', [
      'sign',
      '--mode',
      'anyone',
      '--input',
      target.unsigned,
      '--output',
      target.signed,
    ]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return sha256Hex(new TextEncoder().encode(canonicalJson(workflow)));
}

/** The leaf certificate the signed file was signed with. */
async function leafCertificate(signed: string): Promise<{ subject: string; expiresAt: string }> {
  const { chain } = await openSignedShortcut(signed);
  const [leaf] = chain;
  if (leaf === undefined) throw new Error('the signed file has no signing certificate');
  return { subject: leaf.subject, expiresAt: leaf.expiresAt };
}

function inputsFrom(values: { url?: string; version?: string }): ShortcutInputs {
  if (values.url === undefined || values.version === undefined) {
    throw new Error('usage: generate.ts --url <ingest URL> --version <n> [--out <dir>]');
  }
  return { ingestUrl: values.url, version: Number(values.version) };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { url: { type: 'string' }, version: { type: 'string' }, out: { type: 'string' } },
  });
  const inputs = inputsFrom(values);
  if (values.out !== undefined) {
    const dir = path.resolve(values.out);
    await build(inputs, {
      unsigned: path.join(dir, 'nett.unsigned.shortcut'),
      signed: path.join(dir, 'nett.shortcut'),
    });
    process.stdout.write(`Nett v${inputs.version} for ${inputs.ingestUrl} -> ${dir}/nett.shortcut\n`);
    return;
  }
  const refused = shippedUrlProblem(inputs.ingestUrl);
  if (refused !== null) throw new Error(refused);
  const target = {
    unsigned: path.join(REPO_ROOT, UNSIGNED_PATH),
    signed: path.join(REPO_ROOT, signedPath(inputs.version)),
  };
  const workflowSha256 = await build(inputs, target);
  const manifest: ShortcutManifest = {
    version: inputs.version,
    ingestUrl: inputs.ingestUrl,
    patterns: { ...SHORTCUT_PATTERNS },
    signingCertificate: await leafCertificate(target.signed),
    workflowSha256,
    unsigned: {
      path: UNSIGNED_PATH,
      sha256: await sha256Hex(new Uint8Array(await readFile(target.unsigned))),
    },
    signed: {
      path: signedPath(inputs.version),
      sha256: await sha256Hex(new Uint8Array(await readFile(target.signed))),
    },
  };
  await writeFile(path.join(REPO_ROOT, MANIFEST_PATH), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`Nett v${inputs.version} for ${inputs.ingestUrl} -> ${manifest.signed.path}\n`);
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
await main();
