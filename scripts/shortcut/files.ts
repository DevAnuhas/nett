/**
 * Where the shipped Shortcut lives, and its manifest: what the generator built it from. Tests read
 * these to fail when the parsers, the generator or the committed files drift apart.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
export const MANIFEST_PATH = 'shortcut/manifest.json';
export const UNSIGNED_PATH = 'shortcut/nett.unsigned.shortcut';

/** The signed file for a version, as served (apps/web/public is the site root). */
export function signedPath(version: number): string {
  return `apps/web/public/shortcuts/nett-v${version}.shortcut`;
}

export interface ShortcutManifest {
  version: number;
  ingestUrl: string;
  /** Every pattern the shortcut runs, by step (SHORTCUT_PATTERNS when it was built). */
  patterns: Record<string, string>;
  /** The leaf certificate `shortcuts sign` used: re-sign before it expires (docs/shortcut.md). */
  signingCertificate: { subject: string; expiresAt: string };
  /** sha256 of the workflow plist as canonical JSON (what the generator built). */
  workflowSha256: string;
  unsigned: { path: string; sha256: string };
  signed: { path: string; sha256: string };
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Canonical JSON: object keys sorted, so the hash does not depend on key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

export async function readRepoFile(relative: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await readFile(path.join(REPO_ROOT, relative)));
}

function isManifest(value: unknown): value is ShortcutManifest {
  if (typeof value !== 'object' || value === null) return false;
  const version: unknown = Reflect.get(value, 'version');
  const url: unknown = Reflect.get(value, 'ingestUrl');
  return typeof version === 'number' && typeof url === 'string';
}

export async function readManifest(): Promise<ShortcutManifest> {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(await readRepoFile(MANIFEST_PATH)));
  if (!isManifest(parsed)) throw new TypeError(`${MANIFEST_PATH} is not a shortcut manifest`);
  return parsed;
}
