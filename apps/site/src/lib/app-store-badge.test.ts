// oxlint-disable-next-line import/no-nodejs-modules -- hashes the shipped file; tests run in Node
import { createHash } from 'node:crypto';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { APP_STORE_BADGE } from './app-store-badge';

const BADGES = new URL('../../public/badges/', import.meta.url);

describe('the App Store badge', () => {
  it('is Apple’s artwork byte for byte: never altered, recoloured or redrawn', async () => {
    const bytes = await readFile(new URL(APP_STORE_BADGE.file, BADGES));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(APP_STORE_BADGE.sha256);
  });

  it('is the only badge the website ships', async () => {
    await expect(readdir(BADGES)).resolves.toStrictEqual([APP_STORE_BADGE.file]);
  });

  it('carries nothing that runs or loads: no script, no link, no embedded picture', async () => {
    const svg = await readFile(new URL(APP_STORE_BADGE.file, BADGES), 'utf8');
    expect(svg.match(/<script|href=|<image|<foreignObject|<style|\son[a-z]+=/giu)).toBeNull();
  });

  it('is served from the website’s own folder, and named in Apple’s words', () => {
    expect([APP_STORE_BADGE.src, APP_STORE_BADGE.alt]).toStrictEqual([
      '/badges/download-on-the-app-store.svg',
      'Download on the App Store',
    ]);
  });

  it('is never drawn under Apple’s minimum height of 40, and keeps the artwork’s shape', () => {
    expect([APP_STORE_BADGE.height >= 40, Math.round((APP_STORE_BADGE.height * 119.664) / 40)]).toStrictEqual(
      [true, APP_STORE_BADGE.width],
    );
  });
});
