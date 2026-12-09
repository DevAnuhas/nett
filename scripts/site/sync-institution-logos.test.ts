// oxlint-disable-next-line import/no-nodejs-modules -- compares files on disk; tests run in Node
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { siteLogoFiles } from '../../apps/site/src/lib/institutions.ts';
import { LOGO_COPY_DIR, LOGO_SOURCE_DIR } from './sync-institution-logos.ts';

/** The logos the website shows: every bank and wallet in the catalog that has one. */
const SITE_LOGO_FILES = siteLogoFiles();

function repoUrl(path: string): URL {
  return new URL(`../../${path}`, import.meta.url);
}

/** Whether the website's copy of a logo is byte for byte the web app's stored file. */
async function sameBytes(file: string): Promise<boolean> {
  const [source, copy] = await Promise.all([
    readFile(repoUrl(`${LOGO_SOURCE_DIR}/${file}`)),
    readFile(repoUrl(`${LOGO_COPY_DIR}/${file}`)),
  ]);
  return source.equals(copy);
}

describe('the website’s bank logos', () => {
  it('are exactly the files the website shows: run bun scripts/site/sync-institution-logos.ts', async () => {
    const copies = await readdir(repoUrl(LOGO_COPY_DIR));
    expect(copies.toSorted()).toStrictEqual(SITE_LOGO_FILES.toSorted());
  });

  it.each(SITE_LOGO_FILES)('%s is byte for byte the web app’s stored copy', async (file) => {
    await expect(sameBytes(file)).resolves.toBe(true);
  });
});
