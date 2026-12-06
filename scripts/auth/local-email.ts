/** Reads the local sign-in email settings and templates (the files local Supabase uses). */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { emailConfigPatch, localEmailConfig, parseJsonc } from './email-config.ts';
import type { AuthConfigPatch, LocalEmailConfig } from './email-config.ts';

export const REPO_ROOT = path.join(import.meta.dirname, '..', '..');

export interface LocalEmail {
  local: LocalEmailConfig;
  templates: { magicLink: string; confirmation: string };
  patch: AuthConfigPatch;
}

/** content_path in config.jsonc is relative to the project root, as the Supabase CLI reads it. */
export async function readLocalEmail(root = REPO_ROOT): Promise<LocalEmail> {
  const local = localEmailConfig(
    parseJsonc(await readFile(path.join(root, 'supabase/config.jsonc'), 'utf8')),
  );
  const [magicLink, confirmation] = await Promise.all([
    readFile(path.join(root, local.magicLink.contentPath), 'utf8'),
    readFile(path.join(root, local.confirmation.contentPath), 'utf8'),
  ]);
  const templates = { magicLink, confirmation };
  return { local, templates, patch: emailConfigPatch(local, templates) };
}
