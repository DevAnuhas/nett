/**
 * The committed Shortcut is what the generator builds from today's parsers. When a parser's
 * signatures, the OTP pattern or the generator change, this fails until the file is rebuilt,
 * re-signed and its version bumped (docs/shortcut.md).
 */
import { describe, expect, it } from 'vitest';
import { SHORTCUT_PATTERNS } from '@nett/core/parsers/shortcut.ts';
import {
  UNSIGNED_PATH,
  canonicalJson,
  readManifest,
  readRepoFile,
  sha256Hex,
  signedPath,
} from '../../../../../scripts/shortcut/files.ts';
import { buildNettShortcut } from '../../../../../scripts/shortcut/workflow.ts';

const REBUILD =
  'rebuild: bun scripts/shortcut/generate.ts --url <ingest URL> --version <next> (docs/shortcut.md)';

function startsWith(bytes: Uint8Array, magic: string): boolean {
  return new TextDecoder().decode(bytes.slice(0, magic.length)) === magic;
}

describe('the committed Nett Shortcut', () => {
  it('carries the patterns the parsers declare today', async () => {
    const manifest = await readManifest();
    // On a mismatch, `fix` in the diff says how to rebuild.
    expect({ patterns: manifest.patterns, fix: REBUILD }).toStrictEqual({
      patterns: { ...SHORTCUT_PATTERNS },
      fix: REBUILD,
    });
  });

  it('is what the generator builds today', async () => {
    const manifest = await readManifest();
    const built = buildNettShortcut({ ingestUrl: manifest.ingestUrl, version: manifest.version });
    const workflowSha256 = await sha256Hex(new TextEncoder().encode(canonicalJson(built)));
    expect({ workflowSha256, fix: REBUILD }).toStrictEqual({
      workflowSha256: manifest.workflowSha256,
      fix: REBUILD,
    });
  });

  it('commits the unsigned plist and the signed file the generator wrote', async () => {
    const manifest = await readManifest();
    const [unsigned, signed] = await Promise.all([
      readRepoFile(UNSIGNED_PATH),
      readRepoFile(signedPath(manifest.version)),
    ]);
    expect({
      paths: [manifest.unsigned.path, manifest.signed.path],
      hashes: [await sha256Hex(unsigned), await sha256Hex(signed)],
      magic: [startsWith(unsigned, 'bplist00'), startsWith(signed, 'AEA1')],
    }).toStrictEqual({
      paths: [UNSIGNED_PATH, signedPath(manifest.version)],
      hashes: [manifest.unsigned.sha256, manifest.signed.sha256],
      magic: [true, true],
    });
  });

  it('calls an https ingest URL', async () => {
    const manifest = await readManifest();
    expect(new URL(manifest.ingestUrl).protocol).toBe('https:');
  });

  // Deliberately on the wall clock: this test starts failing 90 days before the signing certificate
  // expires, so the re-sign (docs/shortcut.md) is never a surprise.
  it('is signed with a certificate that has more than 90 days left', async () => {
    const manifest = await readManifest();
    const daysLeft = (Date.parse(manifest.signingCertificate.expiresAt) - Date.now()) / 86_400_000;
    expect({
      daysLeft: Math.floor(daysLeft) > 90,
      expiresAt: manifest.signingCertificate.expiresAt,
    }).toStrictEqual({
      daysLeft: true,
      expiresAt: manifest.signingCertificate.expiresAt,
    });
  });

  it('states that expiry in docs/shortcut.md', async () => {
    const manifest = await readManifest();
    const docs = new TextDecoder().decode(await readRepoFile('docs/shortcut.md'));
    const day = new Date(manifest.signingCertificate.expiresAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    expect(docs).toContain(`expires on ${day}`);
  });
});
