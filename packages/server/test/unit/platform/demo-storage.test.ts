/**
 * Removing an owner's stored files (Start over, the demo reset, the reset script) against a fake
 * Storage REST API that answers as storage-api does (test/support/fake-storage.ts): listings in
 * pages, folders matched in any case, deletes by exact name. An owner with more files than one
 * page must still lose every one of them, and no one else's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countOwnerObjects, removeOwnerObjects } from '../../../src/platform/demo-storage.ts';
import { fakeStorage, STORAGE_CONFIG as CONFIG } from '../../support/fake-storage.ts';

const OWNER = '6b1f0c2e-0000-4000-8000-000000000001';
const OTHER = '6b1f0c2e-0000-4000-8000-000000000002';

/** Files that are not the owner's: another owner's, and a folder whose name only starts with the owner id. */
const NOT_OWNERS = [`${OTHER}/statements/2026/00000.csv`, `${OWNER}x/receipts/0.jpg`];

/** 2,500 statement files in one folder, three photos in another, and files that are not the owner's. */
function manyFiles(): string[] {
  return [
    ...Array.from({ length: 2500 }, (_, i) => `${OWNER}/statements/2026/${String(i).padStart(5, '0')}.csv`),
    ...Array.from({ length: 3 }, (_, i) => `${OWNER}/receipts/${String(i)}.jpg`),
    ...NOT_OWNERS,
  ];
}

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

describe('owner files in storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('counts every file of the owner, past the 1000 one listing returns', async () => {
    fakeStorage(manyFiles());
    await expect(countOwnerObjects(CONFIG, OWNER)).resolves.toBe(2503);
  });

  it('removes every file of the owner in deletes of at most 1000, and nothing of anyone else', async () => {
    const store = fakeStorage(manyFiles());
    const removed = await removeOwnerObjects(CONFIG, OWNER);
    expect({ removed, left: [...store.objects], deletes: store.deletes }).toStrictEqual({
      removed: 2503,
      left: NOT_OWNERS,
      deletes: [1000, 1000, 503],
    });
  });

  it('removes exactly 1000 files in one delete (a full last page ends the listing)', async () => {
    const store = fakeStorage(Array.from({ length: 1000 }, (_, i) => `${OWNER}/receipts/${String(i)}.jpg`));
    await expect(removeOwnerObjects(CONFIG, OWNER)).resolves.toBe(1000);
    expect([store.objects.size, store.deletes]).toStrictEqual([0, [1000]]);
  });

  it('hands every Storage call the caller’s signal, so a step deadline cancels it', async () => {
    fakeStorage([...manyFiles()]);
    const signals = recordSignals();
    const step = new AbortController();
    await removeOwnerObjects(CONFIG, OWNER, { signal: step.signal });
    // Listings of the owner's folder and its two subfolders, three deletes: all under the one signal.
    expect({ calls: signals.length, all: signals.every((s) => s === step.signal) }).toStrictEqual({
      calls: 9,
      all: true,
    });
  });

  it('sends no delete for an owner without files', async () => {
    const store = fakeStorage([`${OTHER}/receipts/0.jpg`]);
    await expect(removeOwnerObjects(CONFIG, OWNER)).resolves.toBe(0);
    expect([store.objects.size, store.deletes]).toStrictEqual([1, []]);
  });

  it('stops with an error after its last page when the listing never comes back short, instead of asking forever', async () => {
    // Every page full (1000 entries, Storage's page) whatever the offset. A few pages prove the stop:
    // at the default (1000 pages) the same run lists a million entries.
    fakeStorage(
      Array.from({ length: 1000 }, (_, i) => `${OWNER}/receipts/${String(i)}.jpg`),
      { endless: true },
    );
    const calls = recordSignals();
    await expect(countOwnerObjects(CONFIG, OWNER, { maxPages: 3 })).rejects.toThrow(
      'storage list: more than 3 pages under one folder',
    );
    // The owner's folder (one entry, receipts/, so it ends at once), then the three full pages of receipts/.
    expect(calls).toHaveLength(1 + 3);
  });

  it('a failed delete throws with earlier batches gone; running it again removes the rest', async () => {
    const store = fakeStorage(manyFiles(), { failDelete: 2 });
    await expect(removeOwnerObjects(CONFIG, OWNER)).rejects.toThrow('storage delete failed: 500');
    const afterFailure = store.objects.size;
    await expect(removeOwnerObjects(CONFIG, OWNER)).resolves.toBe(1503);
    expect([afterFailure, [...store.objects]]).toStrictEqual([1505, NOT_OWNERS]);
  });

  it('refuses a user id that is not a uuid before calling storage', async () => {
    const store = fakeStorage(manyFiles());
    await expect(removeOwnerObjects(CONFIG, '../')).rejects.toThrow(RangeError);
    await expect(countOwnerObjects(CONFIG, '../')).rejects.toThrow(RangeError);
    expect(store.deletes).toStrictEqual([]);
  });

  it('counts only what Storage removed, not what it listed', async () => {
    // A folder spelled in capitals is listed with the owner's (any case), but its file is not the
    // owner's exact name, so the delete skips it. It must not be reported as removed.
    const variant = `${OWNER.toUpperCase()}/receipts/variant.jpg`;
    const store = fakeStorage([...manyFiles(), variant]);
    expect({
      counted: await countOwnerObjects(CONFIG, OWNER),
      removed: await removeOwnerObjects(CONFIG, OWNER),
      left: [...store.objects],
    }).toStrictEqual({ counted: 2504, removed: 2503, left: [...NOT_OWNERS, variant] });
  });

  it('removes the owner’s files when the id comes in capitals (paths hold it in lower case)', async () => {
    // Storage lists a folder in any case but deletes exact names: capitals would list every file
    // and delete none of them.
    const store = fakeStorage(manyFiles());
    const id = OWNER.toUpperCase();
    expect({
      counted: await countOwnerObjects(CONFIG, id),
      removed: await removeOwnerObjects(CONFIG, id),
      left: [...store.objects],
    }).toStrictEqual({ counted: 2503, removed: 2503, left: NOT_OWNERS });
  });
});
