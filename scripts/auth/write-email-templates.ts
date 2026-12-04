/**
 * Writes supabase/templates/*.html from scripts/auth/email-templates.ts (D-101). Run it after
 * changing the words or the design; a unit test fails while a committed file differs.
 *
 *   bun scripts/auth/write-email-templates.ts
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AUTH_EMAILS, AUTH_EMAIL_KEYS, renderAuthEmail } from './email-templates.ts';
import { REPO_ROOT } from './local-email.ts';

async function main(): Promise<void> {
  await Promise.all(
    AUTH_EMAIL_KEYS.map(async (key) =>
      writeFile(path.join(REPO_ROOT, 'supabase/templates', AUTH_EMAILS[key].file), renderAuthEmail(key)),
    ),
  );
  process.stdout.write(`wrote ${AUTH_EMAIL_KEYS.length} templates to supabase/templates/\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
