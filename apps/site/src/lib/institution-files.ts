/**
 * Where bank and wallet logos are served on the website. Plain constants with no imports, because
 * next.config.ts loads this module before any alias or workspace package can be resolved.
 *
 * Logos are stored copies in /public/institutions, written by scripts/site/sync-institution-logos.ts
 * from the web app's folder and never hotlinked (sources: docs/brand-sources.md).
 */
const FOLDER = '/institutions/';

/** Every file under /institutions (next.config.ts `headers()` source). */
export const INSTITUTION_FILES_SOURCE = `${FOLDER}:file*`;

/** A logo's URL, from its file name in the catalog. */
export function institutionLogoSrc(file: string): string {
  return `${FOLDER}${file}`;
}
