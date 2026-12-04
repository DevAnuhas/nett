/** Reads the local sign-in email settings and templates (the files local Supabase uses). */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { emailConfigPatch, localEmailConfig, parseJsonc } from './email-config.ts';
import type { AuthConfigPatch, LocalEmailConfig } from './email-config.ts';
import { AUTH_EMAIL_KEYS, perEmail } from './email-templates.ts';
import type { AuthEmailKey } from './email-templates.ts';

export const REPO_ROOT = path.join(import.meta.dirname, '..', '..');

export interface LocalEmail {
  /** The whole parsed config.jsonc (the cutover reads more than email from it). */
  config: unknown;
  local: LocalEmailConfig;
  templates: Record<AuthEmailKey, string>;
  patch: AuthConfigPatch;
}

/** content_path in config.jsonc is relative to the project root, as the Supabase CLI reads it. */
export async function readLocalEmail(root = REPO_ROOT): Promise<LocalEmail> {
  const config = parseJsonc(await readFile(path.join(root, 'supabase/config.jsonc'), 'utf8'));
  const local = localEmailConfig(config);
  const bodies = new Map(
    await Promise.all(
      AUTH_EMAIL_KEYS.map(
        async (key) =>
          [key, await readFile(path.join(root, local.templates[key].contentPath), 'utf8')] as const,
      ),
    ),
  );
  const templates = perEmail((key) => bodies.get(key) ?? '');
  return { config, local, templates, patch: emailConfigPatch(local, templates) };
}
