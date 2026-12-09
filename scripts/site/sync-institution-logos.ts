/**
 * Copies the bank logos the website shows from the web app's stored copies
 * (apps/web/public/institutions, sources in docs/brand-sources.md) into the website's own public
 * folder. The copies are committed, so the website builds from its own folder alone;
 * sync-institution-logos.test.ts fails when a copy is missing, extra or no longer the same bytes.
 *
 * Usage, from the repo root: bun scripts/site/sync-institution-logos.ts
 */
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import process from 'node:process';
import { siteLogoFiles } from '../../apps/site/src/lib/institutions.ts';

/** The logos the website shows: every bank and wallet in the catalog that has one. */
const SITE_LOGO_FILES = siteLogoFiles();

/** Repo-relative folders: where the stored logos live, and where the website's copies go. */
export const LOGO_SOURCE_DIR = 'apps/web/public/institutions';
export const LOGO_COPY_DIR = 'apps/site/public/institutions';

function repoUrl(path: string): URL {
  return new URL(`../../${path}`, import.meta.url);
}

/** Makes the website's folder hold exactly the logos it shows: copies each, removes anything else. */
export async function syncInstitutionLogos(): Promise<string[]> {
  await mkdir(repoUrl(LOGO_COPY_DIR), { recursive: true });
  const present = await readdir(repoUrl(LOGO_COPY_DIR));
  const stale = present.filter((file) => !SITE_LOGO_FILES.includes(file));
  await Promise.all(stale.map(async (file) => rm(repoUrl(`${LOGO_COPY_DIR}/${file}`))));
  await Promise.all(
    SITE_LOGO_FILES.map(async (file) =>
      copyFile(repoUrl(`${LOGO_SOURCE_DIR}/${file}`), repoUrl(`${LOGO_COPY_DIR}/${file}`)),
    ),
  );
  return [...SITE_LOGO_FILES];
}

async function main(): Promise<void> {
  const copied = await syncInstitutionLogos();
  process.stdout.write(`copied ${copied.join(', ')} to ${LOGO_COPY_DIR}\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
