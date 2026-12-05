/**
 * An in-memory `originals` bucket behind the Storage REST API, installed as the global fetch, for
 * tests of removing an owner's stored files. It answers the way storage-api does (checked against
 * storage-api v1.103.0):
 *
 * - a listing matches the prefix's folder in any letter case, and returns the names directly under
 *   it (files with an id, folders with a null id), sorted, `limit` of them from `offset`;
 * - a delete takes exact object names (`prefixes`) and answers with the objects it removed, so a
 *   name that does not exist exactly is skipped, never matched as a prefix;
 * - a file in a listing carries `created_at` and `updated_at` (ISO text), a folder null for both.
 *
 * One difference on purpose: this fake refuses a delete of more than 1000 names (the module's batch
 * size). storage-api v1.103.0 took 1001, so the fake is the stricter of the two.
 *
 * Callers undo the stub with `vi.unstubAllGlobals()` in `afterEach`.
 */
import { vi } from 'vitest';
import type { StorageConfig } from '../../src/platform/demo-storage.ts';

export const STORAGE_CONFIG: StorageConfig = { url: 'http://storage.test/', secretKey: 'synthetic-secret' };

const LIST_URL = 'http://storage.test/storage/v1/object/list/originals';
const OBJECTS_URL = 'http://storage.test/storage/v1/object/originals';
const MAX_DELETE = 1000;

/** When a file was stored unless the test says otherwise (`storedAt`): long before any test's clock. */
export const FAKE_STORED_AT = '2026-01-01T00:00:00.000Z';

export interface FakeStorage {
  /** Every object name in the bucket. */
  objects: Set<string>;
  /** Names per delete that succeeded, in order. */
  deletes: number[];
}

export interface StorageFaults {
  /** The delete call (1 = the first) that fails with a 500. */
  failDelete?: number;
  /** A broken listing: every page is full, whatever the offset. */
  endless?: boolean;
  /** Runs at each delete call, before anything is removed. */
  beforeDelete?: () => Promise<void>;
  /** A file's `created_at` and `updated_at` as Storage would send them (default FAKE_STORED_AT). */
  storedAt?: ReadonlyMap<string, string | null>;
  /** A file's `updated_at` when it differs from its `created_at` (`storedAt`). */
  updatedAt?: ReadonlyMap<string, string | null>;
}

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

const field = (body: unknown, key: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;

interface ListedEntry {
  name: string;
  id: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** The names directly under `prefix`, matched in any case as Storage matches them, sorted. */
function entriesUnder(
  objects: ReadonlySet<string>,
  prefix: string,
  times: { storedAt: ReadonlyMap<string, string | null>; updatedAt: ReadonlyMap<string, string | null> },
): ListedEntry[] {
  /** Name → the file's full path, or null for a folder. */
  const names = new Map<string, string | null>();
  const folder = prefix.toLowerCase();
  for (const path of objects) {
    if (!path.toLowerCase().startsWith(folder)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash === -1) names.set(rest, path);
    else names.set(rest.slice(0, slash), null);
  }
  return [...names.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, path]) => {
      if (path === null) return { name, id: null, created_at: null, updated_at: null };
      const created = times.storedAt.has(path) ? (times.storedAt.get(path) ?? null) : FAKE_STORED_AT;
      const updated = times.updatedAt.has(path) ? (times.updatedAt.get(path) ?? null) : created;
      return { name, id: `id-${name}`, created_at: created, updated_at: updated };
    });
}

/** One page of a listing, as storage-api answers it (every page full when the listing is endless). */
function listing(store: FakeStorage, body: unknown, faults: StorageFaults | undefined): Response {
  const limit = Number(field(body, 'limit') ?? 100);
  const offset = Number(field(body, 'offset') ?? 0);
  const entries = entriesUnder(store.objects, String(field(body, 'prefix')), {
    storedAt: faults?.storedAt ?? new Map(),
    updatedAt: faults?.updatedAt ?? new Map(),
  });
  return json(faults?.endless === true ? entries.slice(0, limit) : entries.slice(offset, offset + limit));
}

/** Installs a bucket holding `paths` as the global fetch. */
export function fakeStorage(paths: readonly string[], faults?: StorageFaults): FakeStorage {
  const store: FakeStorage = { objects: new Set(paths), deletes: [] };
  let deleteCalls = 0;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit): Promise<Response> => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (input === LIST_URL && init?.method === 'POST') return listing(store, body, faults);
    if (input === OBJECTS_URL && init?.method === 'DELETE') {
      deleteCalls += 1;
      await faults?.beforeDelete?.();
      const prefixes = field(body, 'prefixes');
      if (!Array.isArray(prefixes) || prefixes.length === 0 || prefixes.length > MAX_DELETE) {
        return json({ error: `prefixes must hold 1 to ${String(MAX_DELETE)} names` }, 400);
      }
      if (deleteCalls === faults?.failDelete) return json({ error: 'unavailable' }, 500);
      const removed = prefixes.map(String).filter((name) => store.objects.delete(name));
      store.deletes.push(prefixes.length);
      return json(removed.map((name) => ({ name, bucket_id: 'originals' })));
    }
    return json({ error: 'not found' }, 404);
  });
  return store;
}
