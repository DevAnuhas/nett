// oxlint-disable-next-line import/no-nodejs-modules -- hashes the shipped files; tests run in Node
import { createHash } from 'node:crypto';
// oxlint-disable-next-line import/no-nodejs-modules -- see above
import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ILLUSTRATIONS, illustrationSrc } from './illustrations';
import type { Illustration } from './illustrations';

const PUBLIC_DIR = new URL('../../public/illustrations/', import.meta.url);
const SITE_DOC = new URL('../../../../docs/site.md', import.meta.url);

async function sha256(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(new URL(file, PUBLIC_DIR)))
    .digest('hex');
}

function isFromTheLicensedSet(illustration: Illustration): boolean {
  return [
    illustration.source.startsWith('https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/'),
    illustration.licence.startsWith('CC0 1.0'),
    illustration.maker === '3dicons, Vijay Verma',
  ].every(Boolean);
}

/** Whether the document names the file, in code, with its source and its licence. */
function isListedIn(doc: string, illustration: Illustration): boolean {
  return [`\`${illustration.file}\``, illustration.source, 'CC0'].every((needle) => doc.includes(needle));
}

describe('illustrations', () => {
  it('ships exactly the files that are listed, and nothing unlisted', async () => {
    const shipped = await readdir(PUBLIC_DIR);
    expect(shipped.toSorted()).toStrictEqual(
      ILLUSTRATIONS.map((illustration) => illustration.file).toSorted(),
    );
  });

  it.each(ILLUSTRATIONS)(
    '$file is byte for byte what was downloaded from its source',
    async (illustration) => {
      await expect(sha256(illustration.file)).resolves.toBe(illustration.sha256);
    },
  );

  it('comes only from the licensed set: 3dicons, CC0, from its own address', () => {
    expect(ILLUSTRATIONS.filter((illustration) => !isFromTheLicensedSet(illustration))).toStrictEqual([]);
  });

  it('never ships the cash or money-bag objects, which carry a dollar sign', () => {
    expect(
      ILLUSTRATIONS.filter((illustration) => /money|cash|dollar|coin/iu.test(illustration.file)),
    ).toStrictEqual([]);
  });

  it('lists each file in docs/site.md with its source and its licence', async () => {
    const doc = await readFile(SITE_DOC, 'utf8');
    const unlisted = ILLUSTRATIONS.filter((illustration) => !isListedIn(doc, illustration));
    expect(unlisted.map((illustration) => illustration.file)).toStrictEqual([]);
  });

  it('serves a picture from the website’s own folder', () => {
    expect(ILLUSTRATIONS.map((illustration) => illustrationSrc(illustration))).toStrictEqual([
      '/illustrations/locker-dynamic-color.png',
    ]);
  });
});
