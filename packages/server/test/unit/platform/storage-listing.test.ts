/**
 * What the scheduled clean-up of stored files (D-119) asks of Storage, against the fake Storage REST
 * API that answers as storage-api does (test/support/fake-storage.ts): the owner folders at a
 * bucket's root, an owner's objects with when each was stored, and a delete of exact paths that
 * refuses, before any call, a path outside the owner's folder.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listOwnerObjects, listRootFolders, removeOwnerPaths } from '../../../src/platform/demo-storage.ts';
import { FAKE_STORED_AT, fakeStorage, STORAGE_CONFIG as CONFIG } from '../../support/fake-storage.ts';

const OWNER = '6b1f0c2e-0000-4000-8000-000000000001';
const OTHER = '6b1f0c2e-0000-4000-8000-000000000002';

/** Wraps the stubbed Storage so each call's abort signal is recorded (null when none was given). */
function recordSignals(): (AbortSignal | null)[] {
  const storage = globalThis.fetch;
  const signals: (AbortSignal | null)[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    signals.push(init?.signal ?? null);
    return storage(input, init);
  });
  return signals;
}

describe('the bucket root', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the folders at the root, past one page, and never a file stored at the root', async () => {
    const owners = Array.from(
      { length: 1200 },
      (_, i) => `6b1f0c2e-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    fakeStorage([...owners.map((id) => `${id}/receipts/0.jpg`), 'stray-file-at-root.txt']);
    const folders = await listRootFolders(CONFIG);
    expect({
      count: folders.length,
      first: folders[0],
      hasStray: folders.includes('stray-file-at-root.txt'),
    }).toStrictEqual({ count: 1200, first: owners[0], hasStray: false });
  });

  it('hands every listing call the caller’s signal', async () => {
    fakeStorage([`${OWNER}/receipts/0.jpg`]);
    const signals = recordSignals();
    const step = new AbortController();
    await listRootFolders(CONFIG, { signal: step.signal });
    expect(signals).toStrictEqual([step.signal]);
  });
});

describe('an owner’s objects with their age', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists every object under the owner’s folder, nested, with when it was stored', async () => {
    const recent = `${OWNER}/statements/2026/b.csv`;
    fakeStorage([`${OWNER}/receipts/2026/a.jpg`, recent, `${OTHER}/receipts/x.jpg`], {
      storedAt: new Map([[recent, '2026-12-04T10:00:00.000Z']]),
    });
    await expect(listOwnerObjects(CONFIG, OWNER)).resolves.toStrictEqual([
      { path: `${OWNER}/receipts/2026/a.jpg`, storedAt: new Date(FAKE_STORED_AT) },
      { path: recent, storedAt: new Date('2026-12-04T10:00:00.000Z') },
    ]);
  });

  it('gives no time for an object Storage sent without a usable one', async () => {
    const missing = `${OWNER}/receipts/missing.jpg`;
    const garbled = `${OWNER}/receipts/garbled.jpg`;
    fakeStorage([missing, garbled], {
      storedAt: new Map([
        [missing, null],
        [garbled, 'not a time'],
      ]),
    });
    await expect(listOwnerObjects(CONFIG, OWNER)).resolves.toStrictEqual([
      { path: garbled, storedAt: null },
      { path: missing, storedAt: null },
    ]);
  });

  it('takes an update later than the creation as when the object was stored', async () => {
    const updated = `${OWNER}/receipts/updated.jpg`;
    const earlier = `${OWNER}/receipts/earlier.jpg`;
    const garbled = `${OWNER}/receipts/garbled.jpg`;
    fakeStorage([updated, earlier, garbled], {
      storedAt: new Map([
        [updated, '2026-11-01T00:00:00.000Z'],
        [earlier, '2026-11-01T00:00:00.000Z'],
        [garbled, '2026-11-01T00:00:00.000Z'],
      ]),
      updatedAt: new Map([
        [updated, '2026-12-04T10:00:00.000Z'],
        [earlier, '2026-10-01T00:00:00.000Z'],
        [garbled, 'not a time'],
      ]),
    });
    await expect(listOwnerObjects(CONFIG, OWNER)).resolves.toStrictEqual([
      { path: earlier, storedAt: new Date('2026-11-01T00:00:00.000Z') },
      { path: garbled, storedAt: new Date('2026-11-01T00:00:00.000Z') },
      { path: updated, storedAt: new Date('2026-12-04T10:00:00.000Z') },
    ]);
  });

  it('reads the owner’s folder in lower case and refuses an id that is not a uuid', async () => {
    fakeStorage([`${OWNER}/receipts/a.jpg`]);
    const listed = await listOwnerObjects(CONFIG, OWNER.toUpperCase());
    expect(listed.map((o) => o.path)).toStrictEqual([`${OWNER}/receipts/a.jpg`]);
    await expect(listOwnerObjects(CONFIG, '../')).rejects.toThrow(RangeError);
  });
});

describe('removing exact paths of one owner', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('removes only the paths given, in deletes of at most 1000, and nothing else', async () => {
    const mine = Array.from({ length: 1500 }, (_, i) => `${OWNER}/statements/${String(i)}.csv`);
    const kept = `${OWNER}/receipts/kept.jpg`;
    const store = fakeStorage([...mine, kept, `${OTHER}/receipts/x.jpg`]);
    const removed = await removeOwnerPaths(CONFIG, OWNER, mine);
    expect({ removed, deletes: store.deletes, left: [...store.objects] }).toStrictEqual({
      removed: 1500,
      deletes: [1000, 500],
      left: [kept, `${OTHER}/receipts/x.jpg`],
    });
  });

  it('counts only what Storage removed: a path already gone is not counted', async () => {
    const store = fakeStorage([`${OWNER}/receipts/a.jpg`]);
    await expect(
      removeOwnerPaths(CONFIG, OWNER, [`${OWNER}/receipts/a.jpg`, `${OWNER}/receipts/gone.jpg`]),
    ).resolves.toBe(1);
    expect(store.objects.size).toBe(0);
  });

  it('sends nothing for no paths', async () => {
    const store = fakeStorage([`${OWNER}/receipts/a.jpg`]);
    await expect(removeOwnerPaths(CONFIG, OWNER, [])).resolves.toBe(0);
    expect(store.deletes).toStrictEqual([]);
  });

  it.each([
    ['another owner’s file', `${OTHER}/receipts/x.jpg`],
    ['a folder that only starts with the owner id', `${OWNER}x/receipts/0.jpg`],
    ['the owner’s folder itself', `${OWNER}/`],
    ['a path that climbs out', `${OWNER}/../${OTHER}/receipts/x.jpg`],
    ['a backslash', `${OWNER}/receipts\\x.jpg`],
    ['the id in capitals (Storage deletes exact names)', `${OWNER.toUpperCase()}/receipts/x.jpg`],
  ])('refuses %s before calling Storage', async (_what, path) => {
    const store = fakeStorage([`${OWNER}/receipts/a.jpg`, `${OTHER}/receipts/x.jpg`]);
    await expect(removeOwnerPaths(CONFIG, OWNER, [`${OWNER}/receipts/a.jpg`, path])).rejects.toThrow(
      RangeError,
    );
    expect([store.deletes, store.objects.size]).toStrictEqual([[], 2]);
  });

  it('refuses an owner id that is not a uuid', async () => {
    const store = fakeStorage([`${OWNER}/receipts/a.jpg`]);
    await expect(removeOwnerPaths(CONFIG, '../', ['../receipts/a.jpg'])).rejects.toThrow(RangeError);
    expect(store.deletes).toStrictEqual([]);
  });

  it('hands every delete the caller’s signal', async () => {
    const mine = Array.from({ length: 1001 }, (_, i) => `${OWNER}/statements/${String(i)}.csv`);
    fakeStorage(mine);
    const signals = recordSignals();
    const step = new AbortController();
    await removeOwnerPaths(CONFIG, OWNER, mine, { signal: step.signal });
    expect(signals).toStrictEqual([step.signal, step.signal]);
  });

  it('a failed delete throws with the earlier batch gone; a second call removes the rest', async () => {
    const mine = Array.from({ length: 1500 }, (_, i) => `${OWNER}/statements/${String(i)}.csv`);
    const store = fakeStorage(mine, { failDelete: 2 });
    await expect(removeOwnerPaths(CONFIG, OWNER, mine)).rejects.toThrow('storage delete failed: 500');
    const afterFailure = store.objects.size;
    await expect(removeOwnerPaths(CONFIG, OWNER, mine)).resolves.toBe(500);
    expect([afterFailure, store.objects.size]).toStrictEqual([500, 0]);
  });
});
