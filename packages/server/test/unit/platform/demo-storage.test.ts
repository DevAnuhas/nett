/**
 * Removing an owner's stored files (Start over, the demo reset, the reset script) against a fake
 * Storage REST API that answers like the real one: at most 1000 entries per list call, at most 1000
 * paths per delete. An owner with more files must still lose every one of them, and no one else's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countOwnerObjects, removeOwnerObjects } from '../../../src/platform/demo-storage.ts';
import type { StorageConfig } from '../../../src/platform/demo-storage.ts';

const OWNER = '6b1f0c2e-0000-4000-8000-000000000001';
const OTHER = '6b1f0c2e-0000-4000-8000-000000000002';
const MAX = 1000;
const CONFIG: StorageConfig = { url: 'http://storage.test/', secretKey: 'synthetic-secret' };

interface FakeStorage {
  objects: Set<string>;
  deletes: number[];
}

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

const field = (body: unknown, key: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;

/** The names directly under `prefix`, sorted as Storage sorts them: files with an id, folders with a null id. */
function entriesUnder(objects: ReadonlySet<string>, prefix: string): { name: string; id: string | null }[] {
  const names = new Map<string, boolean>();
  for (const path of objects) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash === -1) names.set(rest, true);
    else names.set(rest.slice(0, slash), false);
  }
  return [...names.keys()]
    .toSorted((a, b) => (a < b ? -1 : 1))
    .map((name) => ({ name, id: names.get(name) === true ? `id-${name}` : null }));
}

interface Faults {
  /** The delete call (1 = the first) that fails with a 500. */
  failDelete?: number;
  /** A broken listing: every page is full, whatever the offset. */
  endless?: boolean;
}

/** Installs an in-memory `originals` bucket as the global fetch. */
function fakeStorage(paths: readonly string[], faults?: Faults): FakeStorage {
  const store: FakeStorage = { objects: new Set(paths), deletes: [] };
  let deleteCalls = 0;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit): Promise<Response> => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (input === 'http://storage.test/storage/v1/object/list/originals' && init?.method === 'POST') {
      const limit = Math.min(Number(field(body, 'limit') ?? 100), MAX);
      const offset = Number(field(body, 'offset') ?? 0);
      const entries = entriesUnder(store.objects, String(field(body, 'prefix')));
      return json(faults?.endless === true ? entries.slice(0, limit) : entries.slice(offset, offset + limit));
    }
    if (input === 'http://storage.test/storage/v1/object/originals' && init?.method === 'DELETE') {
      deleteCalls += 1;
      const prefixes = field(body, 'prefixes');
      if (!Array.isArray(prefixes) || prefixes.length === 0 || prefixes.length > MAX) {
        return json({ error: 'prefixes must hold 1 to 1000 paths' }, 400);
      }
      if (deleteCalls === faults?.failDelete) return json({ error: 'unavailable' }, 500);
      store.deletes.push(prefixes.length);
      for (const p of prefixes) store.objects.delete(String(p));
      return json([]);
    }
    return json({ error: 'not found' }, 404);
  });
  return store;
}

/** 2,500 statement files in one folder, three photos in another, and another owner's file. */
function manyFiles(): string[] {
  return [
    ...Array.from({ length: 2500 }, (_, i) => `${OWNER}/statements/2026/${String(i).padStart(5, '0')}.csv`),
    ...Array.from({ length: 3 }, (_, i) => `${OWNER}/receipts/${String(i)}.jpg`),
    `${OTHER}/statements/2026/00000.csv`,
  ];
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
      left: [`${OTHER}/statements/2026/00000.csv`],
      deletes: [1000, 1000, 503],
    });
  });

  it('removes exactly 1000 files in one delete (a full last page ends the listing)', async () => {
    const store = fakeStorage(Array.from({ length: 1000 }, (_, i) => `${OWNER}/receipts/${String(i)}.jpg`));
    await expect(removeOwnerObjects(CONFIG, OWNER)).resolves.toBe(1000);
    expect([store.objects.size, store.deletes]).toStrictEqual([0, [1000]]);
  });

  it('sends no delete for an owner without files', async () => {
    const store = fakeStorage([`${OTHER}/receipts/0.jpg`]);
    await expect(removeOwnerObjects(CONFIG, OWNER)).resolves.toBe(0);
    expect([store.objects.size, store.deletes]).toStrictEqual([1, []]);
  });

  it('stops with an error when the listing never comes back short, instead of asking forever', async () => {
    fakeStorage(
      Array.from({ length: 1000 }, (_, i) => `${OWNER}/receipts/${String(i)}.jpg`),
      { endless: true },
    );
    await expect(countOwnerObjects(CONFIG, OWNER)).rejects.toThrow('more than 1000 pages');
  });

  it('a failed delete throws with earlier batches gone; running it again removes the rest', async () => {
    const store = fakeStorage(manyFiles(), { failDelete: 2 });
    await expect(removeOwnerObjects(CONFIG, OWNER)).rejects.toThrow('storage delete failed: 500');
    const afterFailure = store.objects.size;
    await expect(removeOwnerObjects(CONFIG, OWNER)).resolves.toBe(1503);
    expect([afterFailure, [...store.objects]]).toStrictEqual([1504, [`${OTHER}/statements/2026/00000.csv`]]);
  });

  it('refuses a user id that is not a uuid before calling storage', async () => {
    const store = fakeStorage(manyFiles());
    await expect(removeOwnerObjects(CONFIG, '../')).rejects.toThrow(RangeError);
    expect(store.deletes).toStrictEqual([]);
  });
});
