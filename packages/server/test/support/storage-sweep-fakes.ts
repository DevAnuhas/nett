/**
 * Fakes behind the scheduled clean-up's two ports (storage-sweep.ts): an in-memory Storage with
 * buckets of dated objects, and a database that answers as the migration's functions do (who is
 * still an auth user, Start over's uncleared error rows, the rows that still name a file, the run
 * record). Built inside each test: no state is shared between tests.
 */
import type {
  StartOverLeftover,
  SweepDb,
  SweepRecord,
  SweepStorage,
} from '../../src/platform/storage-sweep.ts';
import type { StoredObject } from '../../src/platform/demo-storage.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** The run's clock: 03:07 on 5 Dec 2026. */
export const NOW = new Date('2026-12-05T03:07:00.000Z');

/** A moment `ms` before NOW. */
export const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

/** Synthetic owner ids (never a real account). */
export const owner = (n: number): string => `6b1f0c2e-0000-4000-8000-${String(n).padStart(12, '0')}`;

export type StorageCall = 'root' | 'list' | 'remove';

export interface StorageFaults {
  /** Calls that throw, keyed `${call}:${ownerId}` (`root:<bucket>` for a bucket's root). */
  fail?: ReadonlySet<string>;
  /** Calls that never answer unless their signal aborts, keyed as `fail`. */
  hang?: ReadonlySet<string>;
  /** Removals that delete this many paths and then throw, keyed by owner id. */
  failAfter?: ReadonlyMap<string, number>;
  /** Runs at every call (a test's clock moves here). */
  onCall?: (call: StorageCall) => void;
}

export interface FakeSweepStorage extends SweepStorage {
  /** Bucket → path → when it was stored. */
  buckets: Map<string, Map<string, Date | null>>;
  /** Every path removed, in order. */
  removed: string[];
  /** How many removal calls were made. */
  removeCalls: number;
  /** Every signal a call was given, in order. */
  signals: AbortSignal[];
  /** Calls made, as `${call}:${owner or bucket}`. */
  calls: string[];
}

/** Waits until the signal aborts, then rejects with its reason: a call that never answers. */
async function hangUntilAborted(signal: AbortSignal): Promise<never> {
  // oxlint-disable-next-line promise/avoid-new -- a call that never answers: no promise API offers one
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      const why: unknown = signal.reason;
      reject(why instanceof Error ? why : new Error('aborted'));
    });
  });
}

export function fakeSweepStorage(
  contents: Record<string, Record<string, Date | null>>,
  faults: StorageFaults = {},
): FakeSweepStorage {
  const buckets = new Map(
    Object.entries(contents).map(([bucket, objects]) => [bucket, new Map(Object.entries(objects))]),
  );
  const objectsOf = (bucket: string): Map<string, Date | null> => {
    const found = buckets.get(bucket) ?? new Map<string, Date | null>();
    buckets.set(bucket, found);
    return found;
  };
  const fake: FakeSweepStorage = {
    buckets,
    removed: [],
    removeCalls: 0,
    signals: [],
    calls: [],
    async listRootFolders(bucket, signal) {
      await enter('root', bucket, signal);
      const folders = new Set<string>();
      for (const path of objectsOf(bucket).keys()) {
        const slash = path.indexOf('/');
        if (slash > 0) folders.add(path.slice(0, slash));
      }
      return [...folders].toSorted();
    },
    async listOwnerObjects(bucket, ownerId, signal) {
      await enter('list', ownerId, signal);
      const listed: StoredObject[] = [];
      for (const [path, storedAt] of objectsOf(bucket)) {
        if (path.startsWith(`${ownerId}/`)) listed.push({ path, storedAt });
      }
      return listed.toSorted((a, b) => (a.path < b.path ? -1 : 1));
    },
    async removeOwnerPaths(bucket, ownerId, paths, signal) {
      fake.removeCalls += 1;
      await enter('remove', ownerId, signal);
      if (paths.some((path) => !path.startsWith(`${ownerId}/`))) throw new RangeError('outside the owner');
      const objects = objectsOf(bucket);
      const limit = faults.failAfter?.get(ownerId);
      let removed = 0;
      for (const path of paths) {
        if (limit !== undefined && removed >= limit) throw new Error('storage delete failed: 500');
        if (objects.delete(path)) {
          removed += 1;
          fake.removed.push(path);
        }
      }
      return removed;
    },
  };

  async function enter(call: StorageCall, key: string, signal: AbortSignal): Promise<void> {
    fake.signals.push(signal);
    fake.calls.push(`${call}:${key}`);
    faults.onCall?.(call);
    if (faults.hang?.has(`${call}:${key}`) === true) await hangUntilAborted(signal);
    if (faults.fail?.has(`${call}:${key}`) === true) throw new Error(`storage ${call} failed: 503`);
  }

  return fake;
}

export interface DbState {
  /** Auth users that exist. */
  users: Set<string>;
  /** Start over's error rows: owner and when (the database keeps them per row; the fake per owner). */
  failures?: StartOverLeftover[];
  /** Per owner, the storage paths their rows still name. */
  references?: Map<string, string[]>;
  /** Owners the batch check calls gone but the check just before deleting finds (a race). */
  presentOnRecheck?: ReadonlySet<string>;
  /** Calls that throw, keyed `${method}:${ownerId}` or the bare method name. */
  fail?: ReadonlySet<string>;
  /** Calls that never answer unless their signal aborts, keyed as `fail`. */
  hang?: ReadonlySet<string>;
  /** Another run holds the record. */
  running?: boolean;
}

export interface FakeSweepDb extends SweepDb {
  /** Finished runs' records, in order. */
  records: SweepRecord[];
  /** Runs started: [startedAt, dryRun]. */
  begun: [Date, boolean][];
  /** Rows written after Start over's leftovers went: owner and how many objects went. */
  cleared: { ownerId: string; removed: number; at: Date }[];
  /** The ids each absent-owners call was asked about. */
  askedAbsent: string[][];
  /** Leftover queries: [before, limit]. */
  askedLeftovers: [Date, number][];
  signals: AbortSignal[];
}

export function fakeSweepDb(state: DbState): FakeSweepDb {
  let runs = 0;
  const db: FakeSweepDb = {
    records: [],
    begun: [],
    cleared: [],
    askedAbsent: [],
    askedLeftovers: [],
    signals: [],
    async beginRun(startedAt, dryRun, signal) {
      await enter('beginRun', signal);
      if (state.running === true) return null;
      db.begun.push([startedAt, dryRun]);
      runs += 1;
      return `run-${String(runs)}`;
    },
    async finishRun(_runId, record, signal) {
      await enter('finishRun', signal);
      db.records.push(record);
    },
    async absentOwners(ids, signal) {
      await enter('absentOwners', signal);
      db.askedAbsent.push([...ids]);
      return ids.filter((id) => !state.users.has(id));
    },
    async ownerExists(ownerId, signal) {
      await enter(`ownerExists:${ownerId}`, signal);
      return state.users.has(ownerId) || state.presentOnRecheck?.has(ownerId) === true;
    },
    async startOverLeftovers(before, limit, signal) {
      await enter('startOverLeftovers', signal);
      db.askedLeftovers.push([before, limit]);
      return (state.failures ?? [])
        .filter((f) => f.failedAt < before && state.users.has(f.ownerId))
        .filter((f) => !db.cleared.some((c) => c.ownerId === f.ownerId && c.at >= f.failedAt))
        .toSorted((a, b) => a.failedAt.getTime() - b.failedAt.getTime())
        .slice(0, limit);
    },
    async referencedPaths(ownerId, signal) {
      await enter(`referencedPaths:${ownerId}`, signal);
      return state.references?.get(ownerId) ?? [];
    },
    async recordLeftoversRemoved(ownerId, removed, signal) {
      await enter(`recordLeftoversRemoved:${ownerId}`, signal);
      db.cleared.push({ ownerId, removed, at: NOW });
    },
  };

  async function enter(key: string, signal: AbortSignal): Promise<void> {
    db.signals.push(signal);
    const method = key.split(':')[0] ?? key;
    if (state.hang?.has(key) === true || state.hang?.has(method) === true) await hangUntilAborted(signal);
    if (state.fail?.has(key) === true || state.fail?.has(method) === true) {
      throw new Error(`database ${method} failed`);
    }
  }

  return db;
}

/** A log that keeps every line and every error, for assertions. */
export function recordingLog(): {
  lines: string[];
  errors: unknown[];
  log: (line: string) => void;
  onError: (error: unknown) => void;
} {
  const lines: string[] = [];
  const errors: unknown[] = [];
  return {
    lines,
    errors,
    log: (line) => {
      lines.push(line);
    },
    onError: (error) => {
      errors.push(error);
    },
  };
}
