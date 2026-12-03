/**
 * Proves the shipped signed shortcut is the committed unsigned one (docs/shortcut.md). macOS only.
 *
 *   - verifies the AEA signature with the leaf certificate's key and unwraps the payload
 *   - diffs the payload plist against shortcut/nett.unsigned.shortcut; only WFWorkflowClientVersion
 *     may differ (signing rewrites it)
 *   - checks the chain ends at Apple Root CA - G3 and that the leaf's expiry is the manifest's
 *
 * Usage: bun scripts/shortcut/verify-signed.ts [signed file]   (default: the manifest's)
 */
import path from 'node:path';
import { REPO_ROOT, UNSIGNED_PATH, readManifest } from './files.ts';
import { run } from './run.ts';
import { openSignedShortcut, plistDifferences } from './signing.ts';

const ALLOWED = new Set(['WFWorkflowClientVersion']);

async function main(): Promise<number> {
  const manifest = await readManifest();
  const file = process.argv[2] ?? path.join(REPO_ROOT, manifest.signed.path);
  const signed = await openSignedShortcut(file);
  const unsigned: unknown = JSON.parse(
    await run('plutil', ['-convert', 'json', '-o', '-', path.join(REPO_ROOT, UNSIGNED_PATH)]),
  );
  const differences = plistDifferences(signed.workflow, unsigned, ALLOWED);
  const [leaf] = signed.chain;
  const root = signed.chain.at(-1);
  const problems = [
    ...differences.map((d) => `payload differs: ${d}`),
    ...(root?.subject.includes('Apple Root CA - G3') === true
      ? []
      : [`chain does not end at Apple Root CA - G3`]),
    ...(leaf?.expiresAt === manifest.signingCertificate.expiresAt
      ? []
      : [`leaf expires ${leaf?.expiresAt ?? '?'}, manifest says ${manifest.signingCertificate.expiresAt}`]),
  ];
  const lines = [
    `${path.relative(REPO_ROOT, file)}: AEA signature verified with the leaf certificate's key`,
    ...signed.chain.map((c, i) => `  chain[${i}] ${c.subject} (expires ${c.expiresAt.slice(0, 10)})`),
    `  payload vs ${UNSIGNED_PATH}: ${differences.length === 0 ? 'identical but for WFWorkflowClientVersion' : `${differences.length} differences`}`,
    ...problems.map((p) => `  PROBLEM ${p}`),
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  return problems.length === 0 ? 0 : 1;
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
process.exitCode = await main();
