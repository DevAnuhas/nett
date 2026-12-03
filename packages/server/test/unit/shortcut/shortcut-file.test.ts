/**
 * The committed Shortcut is what the generator builds from today's parsers. When a parser's
 * signatures, the OTP pattern or the generator change, this fails until the file is rebuilt,
 * re-signed and its version bumped (docs/shortcut.md).
 */
import { describe, expect, it } from 'vitest';
import { SHORTCUT_ALERT_PATTERN, SHORTCUT_OTP_PATTERN } from '@nett/core/parsers/shortcut.ts';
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

describe('the committed nett Shortcut', () => {
  it('carries the patterns the parsers declare today', async () => {
    const manifest = await readManifest();
    // On a mismatch, `fix` in the diff says how to rebuild.
    expect({ otp: manifest.otpPattern, alert: manifest.alertPattern, fix: REBUILD }).toStrictEqual({
      otp: SHORTCUT_OTP_PATTERN,
      alert: SHORTCUT_ALERT_PATTERN,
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
});
