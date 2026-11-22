/** ctx.blobs only ever reaches the owner's own prefix in the originals bucket. */
import { describe, expect, it } from 'vitest';
import { isOwnerPath, ownerBlobStore } from '../../src/db.ts';
import type { BlobStore } from '../../src/db.ts';
import { outcomes } from '../db/platform/outcomes.ts';

const OWNER = '7f3c1e52-0c1a-4a57-9a35-6f1f0e7b2c11';
const OTHER = '0b9d6a1e-5c2f-4e8a-8d3b-2a4c6e8f0a1b';

function recordingStore(): BlobStore & { paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    put: async (path) => {
      paths.push(`put ${path}`);
    },
    signedUrl: async (path) => {
      paths.push(`sign ${path}`);
      return `https://storage.example.test/${path}`;
    },
  };
}

const ESCAPES = [
  `${OTHER}/statements/2026/a.csv`,
  OWNER,
  `${OWNER}/`,
  `/${OWNER}/statements/a.csv`,
  `${OWNER}x/statements/a.csv`,
  `${OWNER}/../${OTHER}/a.csv`,
  `${OWNER}/statements/../../${OTHER}/a.csv`,
  `${OWNER}/./a.csv`,
  `${OWNER}//a.csv`,
  `${OWNER}/statements/`,
  `${OWNER}/statements\\..\\a.csv`,
  `statements/${OWNER}/a.csv`,
];

describe('owner blob paths', () => {
  it('accepts paths under the owner prefix', () => {
    expect(
      [`${OWNER}/statements/2026/a.csv`, `${OWNER}/receipts/b.jpg`, `${OWNER}/a..b.csv`].map((p) =>
        isOwnerPath(p, OWNER),
      ),
    ).toStrictEqual([true, true, true]);
  });

  it('refuses every way out of the prefix', () => {
    expect(ESCAPES.map((p) => isOwnerPath(p, OWNER))).toStrictEqual(ESCAPES.map(() => false));
  });

  it('never lets put or signedUrl reach the store with a foreign path', async () => {
    const store = recordingStore();
    const scoped = ownerBlobStore(store, OWNER);
    const results = await outcomes(
      ESCAPES.flatMap((p) => [scoped.put(p, new Uint8Array([1]), 'text/csv'), scoped.signedUrl(p, 60)]),
    );
    expect(results).toStrictEqual(results.map(() => 'permission_denied'));
    expect(store.paths).toStrictEqual([]);
    await scoped.put(`${OWNER}/statements/a.csv`, new Uint8Array([1]), 'text/csv');
    await expect(scoped.signedUrl(`${OWNER}/statements/a.csv`, 60)).resolves.toBe(
      `https://storage.example.test/${OWNER}/statements/a.csv`,
    );
    expect(store.paths).toStrictEqual([`put ${OWNER}/statements/a.csv`, `sign ${OWNER}/statements/a.csv`]);
  });
});
