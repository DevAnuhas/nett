/**
 * An in-memory `originals` bucket behind the Storage REST API, installed as the global fetch, for
 * tests of removing an owner's stored files. It answers the way storage-api does (checked against
 * storage-api v1.103.0 in review 13):
 *
 * - a listing matches the prefix's folder in any letter case, and returns the names directly under
 *   it (files with an id, folders with a null id), sorted, `limit` of them from `offset`;
 * - a delete takes exact object names (`prefixes`) and answers with the objects it removed, so a
 *   name that does not exist exactly is skipped, never matched as a prefix.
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
}

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

const field = (body: unknown, key: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;

/** The names directly under `prefix`, matched in any case as Storage matches them, sorted. */
function entriesUnder(objects: ReadonlySet<string>, prefix: string): { name: string; id: string | null }[] {
  const names = new Map<string, boolean>();
  const folder = prefix.toLowerCase();
  for (const path of objects) {
    if (!path.toLowerCase().startsWith(folder)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash === -1) names.set(rest, true);
    else names.set(rest.slice(0, slash), false);
  }
  return [...names.keys()]
    .toSorted((a, b) => (a < b ? -1 : 1))
    .map((name) => ({ name, id: names.get(name) === true ? `id-${name}` : null }));
}

/** Installs a bucket holding `paths` as the global fetch. */
export function fakeStorage(paths: readonly string[], faults?: StorageFaults): FakeStorage {
  const store: FakeStorage = { objects: new Set(paths), deletes: [] };
  let deleteCalls = 0;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit): Promise<Response> => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (input === LIST_URL && init?.method === 'POST') {
      const limit = Number(field(body, 'limit') ?? 100);
      const offset = Number(field(body, 'offset') ?? 0);
      const entries = entriesUnder(store.objects, String(field(body, 'prefix')));
      return json(faults?.endless === true ? entries.slice(0, limit) : entries.slice(offset, offset + limit));
    }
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
