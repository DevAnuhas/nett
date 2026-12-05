/**
 * The scheduled clean-up of stored files nothing owns (docs/DECISIONS.md D-119), daily from
 * `POST /api/cron/storage-sweep` (pg_cron). Two parts:
 *
 * 1. **Gone owners.** A folder `<userId>/` at the root of a bucket Nett stores files in, whose owner
 *    is no longer in auth.users: what an account deletion leaves when an upload lands after its
 *    sweep (D-107). Its files go. Who is gone is asked twice: in a batch after the root is listed,
 *    and for that owner alone just before the delete. A live owner's folder is never listed.
 * 2. **Start over's leftovers.** For an owner who still exists, where an outcome row says Start over
 *    could not remove the stored files (`web.start_over_files`, `app.reset_workspace_files`, outcome
 *    `error`; D-114), the removal is tried again, scoped as Start over scoped it (the owner's folder
 *    in `originals`), but only for files stored before that row, and never a file a row still names.
 *    Then a row in the owner's activity log (`system.start_over_files_removed`) says so and names
 *    the failure it covers (`through`): later runs pass that failure by, never a later one.
 *
 * Part 1 refuses to delete anything when too many owners look gone at once (every folder, or more
 * than half of at least ten): the database and Storage may not be the same project's. Part 2 is then
 * skipped too: its owners come from the database, but their files would be listed in that Storage.
 *
 * Conservative throughout: no file younger than the grace period is touched (an upload in flight),
 * a run visits at most `maxOwners` owners per part and removes at most `maxObjects` files, every call
 * to Storage or the database gets its own deadline (`withinTime`), and no owner starts once the
 * run's time budget is spent. One owner's failure is logged and counted, never the end of the run:
 * the next run tries again. Every removal is of files already chosen by these rules, so a run cut
 * short, or a second run, removes nothing it should not. A dry run lists and counts, and changes
 * nothing but its own run record.
 *
 * Each run writes a record on the system side (`nett.storage_sweeps`): its counts per part, whether
 * it was a dry run, whether a cap stopped it short, and the owner ids of part 1 (random UUIDs of gone
 * accounts). Never a path or a file name, and never a live owner's id.
 */
import type { Actor, Sql } from '../db.ts';
import { audit, withUser } from '../db.ts';
import { withinTime } from '../deadline.ts';
import {
  absentAuthUsers,
  authUserExists,
  beginStorageSweep,
  finishStorageSweep,
  listStartOverLeftovers,
} from '../system.ts';
import { listOwnerObjects, listRootFolders, removeOwnerPaths } from './demo-storage.ts';
import type { StorageConfig, StoredObject } from './demo-storage.ts';
import { isUuid } from './validate.ts';

/** Every bucket Nett stores files in (ARCHITECTURE.md §8.6). Part 1 sweeps each. */
export const SWEPT_BUCKETS: readonly string[] = ['originals'];

/** The bucket Start over removes the owner's files from (platform/start-over-files.ts). */
export const START_OVER_BUCKET = 'originals';

export interface StorageSweepLimits {
  /** No file younger than this is touched: it may be an upload still in flight. */
  graceMs: number;
  /** Owners visited per part per run. */
  maxOwners: number;
  /** Files removed per run, both parts together. */
  maxObjects: number;
  /** How long each call to Storage or the database may take before it is abandoned. */
  callTimeoutMs: number;
  /** Nothing new starts once the run has taken this long (counted from before its record begins). */
  budgetMs: number;
  /** From this many owner folders on, more than `maxGoneShare` of them looking gone is refused. */
  goneShareMinFolders: number;
  /** The share of owner folders that may look gone before part 1 refuses to delete (above it: refused). */
  maxGoneShare: number;
}

/**
 * The defaults. The platform allows the route 300 s. The budget counts from before the record
 * begins; after it nothing new starts, and the longest step already started is one owner of part 2
 * (four calls); then the record is finished: 120 + 4 × 20 + 20 = 220 s at worst.
 */
export const STORAGE_SWEEP_LIMITS: Readonly<StorageSweepLimits> = {
  graceMs: 24 * 60 * 60 * 1000,
  maxOwners: 50,
  maxObjects: 5000,
  callTimeoutMs: 20_000,
  budgetMs: 120_000,
  goneShareMinFolders: 10,
  maxGoneShare: 0.5,
};

/** Ids per question to the database about who is gone (nett.auth_users_absent's limit). */
const ABSENT_BATCH = 1000;

/** The nil uuid: a valid id no user has (Auth's service actor). Never an owner's folder. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** An owner who still exists, and when Start over last failed to remove their stored files. */
export interface StartOverLeftover {
  ownerId: string;
  failedAt: Date;
}

/** What the sweep asks of Storage (createSweepStorage; a fake in unit tests). */
export interface SweepStorage {
  /** The folder names at the bucket's root. */
  listRootFolders: (bucket: string, signal: AbortSignal) => Promise<string[]>;
  /** Every object under `<ownerId>/`, with when it was stored. */
  listOwnerObjects: (bucket: string, ownerId: string, signal: AbortSignal) => Promise<StoredObject[]>;
  /** Removes exactly these paths, all inside `<ownerId>/`. Returns how many Storage removed. */
  removeOwnerPaths: (
    bucket: string,
    ownerId: string,
    paths: readonly string[],
    signal: AbortSignal,
  ) => Promise<number>;
}

/** What the sweep asks of the database (createSweepDb; a fake in unit tests). */
export interface SweepDb {
  /** Starts the run's record; null while another run holds it. */
  beginRun: (startedAt: Date, dryRun: boolean, signal: AbortSignal) => Promise<string | null>;
  /** Finishes the run's record. */
  finishRun: (runId: string, record: SweepRecord, signal: AbortSignal) => Promise<void>;
  /** Of these ids (at most 1000), the ones no auth user has. */
  absentOwners: (ids: readonly string[], signal: AbortSignal) => Promise<string[]>;
  /** Whether the auth user exists now. */
  ownerExists: (ownerId: string, signal: AbortSignal) => Promise<boolean>;
  /** Owners whose last failed Start over removal is older than `before` and not yet cleaned up, oldest first. */
  startOverLeftovers: (before: Date, limit: number, signal: AbortSignal) => Promise<StartOverLeftover[]>;
  /** The storage paths the owner's rows still name. */
  referencedPaths: (ownerId: string, signal: AbortSignal) => Promise<string[]>;
  /**
   * Says, in the owner's activity log, that the leftovers of this failed removal went: the row names
   * the failure it covers (`through: failedAt`), so a later failure is still listed.
   */
  recordLeftoversRemoved: (
    leftover: StartOverLeftover,
    removed: number,
    signal: AbortSignal,
  ) => Promise<void>;
}

export interface GoneOwnersCounts {
  /** Folders named as a user id, at the buckets' roots. */
  folders: number;
  /** Of those, the ones whose owner is no longer in auth.users. */
  found: number;
  /** Owners whose old files were removed (in a dry run: would be). */
  owners: number;
  /** Files removed (in a dry run: that would be). */
  objects: number;
  /** Files left because they are younger than the grace period or carry no time. */
  young: number;
  /** Listings, checks or removals that failed: tried again on the next run. */
  failed: number;
  /**
   * Too many owners looked gone at once (every folder, or more than `maxGoneShare` of at least
   * `goneShareMinFolders`), so the run deleted nothing and skipped part 2: the database and Storage
   * may not be one project's.
   */
  refused: boolean;
}

export interface StartOverCounts {
  /** Owners picked this run whose Start over removal failed and is not yet cleaned up. */
  found: number;
  /** Owners whose leftovers are now all gone (in a dry run: would be). */
  owners: number;
  /** Files removed (in a dry run: that would be). */
  objects: number;
  /** Files older than the failed removal that stay because a row still names them. */
  referenced: number;
  /** Owners whose retry failed: tried again on the next run. */
  failed: number;
}

/** A run's record: counts, never a path or a file name; owner ids for part 1 only. */
export interface SweepRecord {
  dryRun: boolean;
  finishedAt: Date;
  goneOwners: GoneOwnersCounts;
  startOver: StartOverCounts;
  /** A cap or the time budget left work this run knew of: the next run continues. */
  capped: boolean;
  /** Part 1's owners whose files were removed (in a dry run: would be): ids of gone accounts. */
  goneOwnerIds: string[];
}

export type StorageSweepResult =
  | { status: 'already_running' }
  | {
      status: 'done';
      dryRun: boolean;
      goneOwners: GoneOwnersCounts;
      startOver: StartOverCounts;
      capped: boolean;
      /** Whether the run's record was written. */
      recorded: boolean;
    };

export interface StorageSweepPorts {
  storage: SweepStorage;
  db: SweepDb;
  /** One line per gone owner and a summary (the adapter's server log). */
  log: (line: string) => void;
  /** Failures, each naming the owner and never a path (the adapter's server log). */
  onError: (error: unknown) => void;
}

export interface StorageSweepOptions {
  /** The run's clock for every age it compares (tests inject it). */
  now: Date;
  /** Lists and counts; removes nothing and writes no activity row. */
  dryRun: boolean;
  /** Over STORAGE_SWEEP_LIMITS. */
  limits?: Partial<StorageSweepLimits>;
  /** Milliseconds, for the time budget (default Date.now; tests move it). */
  clock?: () => number;
}

/** A call to Storage or the database that did not answer within the call deadline. */
export class SweepTimeoutError extends Error {
  override name = 'SweepTimeoutError';

  constructor(step: string, ms: number) {
    super(`${step}: no answer within ${ms} ms`);
  }
}

/** A folder named as paths hold a user id: a uuid in lower case, never the nil id. */
export function isOwnerFolderName(name: string): boolean {
  return isUuid(name) && name === name.toLowerCase() && name !== NIL_UUID;
}

/** Whether the object was stored before `cutoff`. No time is never before: it is left alone. */
function storedBefore(object: StoredObject, cutoff: Date): boolean {
  return object.storedAt !== null && object.storedAt.getTime() < cutoff.getTime();
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown cause';
}

/** One run: its settings, what is left of its caps, and its counts. */
interface Run {
  ports: StorageSweepPorts;
  dryRun: boolean;
  now: Date;
  limits: StorageSweepLimits;
  clock: () => number;
  startedAtMs: number;
  goneVisited: number;
  objectsLeft: number;
  capped: boolean;
  goneOwners: GoneOwnersCounts;
  goneOwnerIds: string[];
  startOver: StartOverCounts;
}

/** One call within the call deadline: its signal aborts then, and the race answers either way. */
async function withinCall<T>(run: Run, step: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ms = run.limits.callTimeoutMs;
  return withinTime(work, ms, () => new SweepTimeoutError(step, ms));
}

/** withinCall, or null when the call failed or ran out of time: `failed` counts and logs it. */
async function attempt<T>(
  run: Run,
  step: string,
  work: (signal: AbortSignal) => Promise<T>,
  failed: (error: unknown) => void,
): Promise<T | null> {
  try {
    return await withinCall(run, step, work);
  } catch (error) {
    failed(error);
    return null;
  }
}

/** Whether the time budget has room for another step; when it has not, the run is capped. */
function timeLeft(run: Run): boolean {
  const ok = run.clock() - run.startedAtMs < run.limits.budgetMs;
  if (!ok) run.capped = true;
  return ok;
}

/** Whether another owner may start: files left under the cap, and time left in the budget. */
function mayStart(run: Run): boolean {
  if (run.objectsLeft <= 0) {
    run.capped = true;
    return false;
  }
  return timeLeft(run);
}

/**
 * Whether so many of the owner folders asked about look gone that the database may not be the one
 * Storage belongs to (a mis-set environment, a preview sharing the production switch): every one of
 * them, or more than `maxGoneShare` of at least `goneShareMinFolders`. Then part 1 deletes nothing.
 */
export function tooManyLookGone(asked: number, gone: number, limits: StorageSweepLimits): boolean {
  if (gone === 0) return false;
  if (gone >= asked) return true;
  return asked >= limits.goneShareMinFolders && gone / asked > limits.maxGoneShare;
}

/** The age before which a file may be touched at all. */
function graceCutoff(run: Run): Date {
  return new Date(run.now.getTime() - run.limits.graceMs);
}

/** Part 1's failure for one owner: counted and logged, never thrown. */
function goneOwnerStayed(run: Run, ownerId: string, error: unknown): void {
  run.goneOwners.failed += 1;
  run.ports.onError(
    new Error(`storage sweep: the stored files of gone owner ${ownerId} stayed (${reason(error)})`),
  );
}

/**
 * How many of a bucket's owner folders were asked about, and which of those owners are no longer in
 * auth.users, in the root's order. Only folders named as a user id are asked about, and the answer
 * can only narrow them down, never add an owner. No question starts once the budget is spent. Null
 * when the root or a question failed (counted, logged).
 */
async function goneOwnersIn(run: Run, bucket: string): Promise<{ asked: number; gone: string[] } | null> {
  const { storage, db, onError } = run.ports;
  try {
    const folders = await withinCall(run, 'root', async (signal) => storage.listRootFolders(bucket, signal));
    const candidates = folders.filter((name) => isOwnerFolderName(name));
    const gone = new Set<string>();
    let asked = 0;
    while (asked < candidates.length && timeLeft(run)) {
      const batch = candidates.slice(asked, asked + ABSENT_BATCH);
      // oxlint-disable-next-line no-await-in-loop -- one question at a time keeps the load on the database flat
      const absent = await withinCall(run, 'absent', async (signal) => db.absentOwners(batch, signal));
      for (const id of absent) gone.add(id);
      asked += batch.length;
    }
    return { asked, gone: candidates.slice(0, asked).filter((id) => gone.has(id)) };
  } catch (error) {
    run.goneOwners.failed += 1;
    onError(new Error(`storage sweep: the gone owners of ${bucket} could not be listed (${reason(error)})`));
    return null;
  }
}

/** Removes one gone owner's files older than the grace period, after asking once more that they are gone. */
async function sweepGoneOwner(run: Run, bucket: string, ownerId: string): Promise<void> {
  const { storage, db, onError, log } = run.ports;
  const stayed = (error: unknown): void => {
    goneOwnerStayed(run, ownerId, error);
  };
  const objects = await attempt(
    run,
    'list',
    async (signal) => storage.listOwnerObjects(bucket, ownerId, signal),
    stayed,
  );
  if (objects === null) return;
  const old = objects.filter((o) => storedBefore(o, graceCutoff(run)));
  run.goneOwners.young += objects.length - old.length;
  const take = old.slice(0, run.objectsLeft);
  if (take.length < old.length) run.capped = true;
  if (take.length === 0) return;
  const exists = await attempt(run, 'check', async (signal) => db.ownerExists(ownerId, signal), stayed);
  if (exists === null) return;
  if (exists) {
    run.goneOwners.failed += 1;
    onError(new Error(`storage sweep: gone owner ${ownerId} is an auth user after all; its files stay`));
    return;
  }
  run.objectsLeft -= take.length;
  const paths = take.map((o) => o.path);
  const removed = run.dryRun
    ? take.length
    : await attempt(
        run,
        'remove',
        async (signal) => storage.removeOwnerPaths(bucket, ownerId, paths, signal),
        stayed,
      );
  if (removed === null) return;
  run.goneOwners.objects += removed;
  run.goneOwners.owners += 1;
  run.goneOwnerIds.push(ownerId);
  const verb = run.dryRun ? 'would be removed' : 'removed';
  log(
    `storage sweep: gone owner ${ownerId}: ${removed} ${verb}, ${objects.length - take.length} kept for now`,
  );
}

/** Part 1: every bucket's folders of gone owners, at most maxOwners of them per run. */
async function sweepGoneOwners(run: Run): Promise<void> {
  for (const bucket of SWEPT_BUCKETS) {
    if (!mayStart(run)) return;
    // oxlint-disable-next-line no-await-in-loop -- one bucket after another, within one budget
    const found = await goneOwnersIn(run, bucket);
    if (found === null) continue;
    const { asked, gone } = found;
    run.goneOwners.folders += asked;
    run.goneOwners.found += gone.length;
    if (tooManyLookGone(asked, gone.length, run.limits)) {
      run.goneOwners.refused = true;
      run.ports.onError(
        new Error(
          `storage sweep: ${gone.length} of ${asked} owner folders in ${bucket} look gone, so none is removed: check that the database and Storage are the same project’s`,
        ),
      );
      continue;
    }
    for (const ownerId of gone) {
      if (run.goneVisited >= run.limits.maxOwners) {
        run.capped = true;
        return;
      }
      if (!mayStart(run)) return;
      run.goneVisited += 1;
      // oxlint-disable-next-line no-await-in-loop -- one owner at a time keeps the load on Storage flat
      await sweepGoneOwner(run, bucket, ownerId);
    }
  }
}

/** Part 2's failure for one owner: counted and logged, never thrown. */
function startOverStayed(run: Run, ownerId: string, error: unknown): void {
  run.startOver.failed += 1;
  run.ports.onError(
    new Error(`storage sweep: Start over’s leftover files of ${ownerId} stayed (${reason(error)})`),
  );
}

/** Part 2's record of one owner's leftovers failed: the files went, the next run says so with 0. */
function recordFailed(run: Run, ownerId: string, error: unknown): void {
  run.startOver.failed += 1;
  run.ports.onError(
    new Error(
      `storage sweep: Start over’s leftover files of ${ownerId} went, but saying so failed (${reason(error)})`,
    ),
  );
}

/**
 * Tries Start over's removal again for one owner: files under their folder stored before the failed
 * removal's row (and before the grace period), never one a row still names (compared in any case:
 * protecting more is never wrong). Once none is left, says so in the owner's activity log.
 */
async function retryStartOver(run: Run, leftover: StartOverLeftover): Promise<void> {
  const { storage, db } = run.ports;
  const { ownerId, failedAt } = leftover;
  const stayed = (error: unknown): void => {
    startOverStayed(run, ownerId, error);
  };
  const paths = await attempt(run, 'named', async (signal) => db.referencedPaths(ownerId, signal), stayed);
  if (paths === null) return;
  const objects = await attempt(
    run,
    'list',
    async (signal) => storage.listOwnerObjects(START_OVER_BUCKET, ownerId, signal),
    stayed,
  );
  if (objects === null) return;
  const named = new Set(paths.map((path) => path.toLowerCase()));
  const grace = graceCutoff(run);
  const cutoff = failedAt < grace ? failedAt : grace;
  const old = objects.filter((o) => storedBefore(o, cutoff));
  const leftovers = old.filter((o) => !named.has(o.path.toLowerCase()));
  run.startOver.referenced += old.length - leftovers.length;
  const take = leftovers.slice(0, run.objectsLeft);
  run.objectsLeft -= take.length;
  const complete = take.length === leftovers.length;
  if (!complete) run.capped = true;
  if (run.dryRun) {
    run.startOver.objects += take.length;
    if (complete) run.startOver.owners += 1;
    return;
  }
  const doomed = take.map((o) => o.path);
  const removed =
    doomed.length === 0
      ? 0
      : await attempt(
          run,
          'remove',
          async (signal) => storage.removeOwnerPaths(START_OVER_BUCKET, ownerId, doomed, signal),
          stayed,
        );
  if (removed === null) return;
  run.startOver.objects += removed;
  // Fewer removed than asked (a file gone meanwhile): not marked done; the next run lists again.
  if (!complete || removed !== doomed.length) return;
  const recorded = await attempt(
    run,
    'record',
    async (signal) => {
      await db.recordLeftoversRemoved(leftover, removed, signal);
      return true;
    },
    (error) => {
      recordFailed(run, ownerId, error);
    },
  );
  if (recorded !== null) run.startOver.owners += 1;
}

/** Part 2: owners whose Start over removal failed, oldest failure first, at most maxOwners per run. */
async function sweepStartOverLeftovers(run: Run): Promise<void> {
  const { maxOwners } = run.limits;
  // Part 1 just distrusted this Storage: an empty listing there proves nothing, and a cleared row
  // written on it would hide an owner's real leftovers for good. Skipped, with no row written.
  if (run.goneOwners.refused) return;
  if (!timeLeft(run)) return;
  // One more than the cap tells whether owners are left for the next run.
  const leftovers = await attempt(
    run,
    'leftovers',
    async (signal) => run.ports.db.startOverLeftovers(graceCutoff(run), maxOwners + 1, signal),
    (error) => {
      run.startOver.failed += 1;
      run.ports.onError(
        new Error(`storage sweep: Start over’s failed removals could not be listed (${reason(error)})`),
      );
    },
  );
  if (leftovers === null) return;
  if (leftovers.length > maxOwners) run.capped = true;
  const picked = leftovers.slice(0, maxOwners);
  run.startOver.found = picked.length;
  for (const leftover of picked) {
    if (!mayStart(run)) return;
    // oxlint-disable-next-line no-await-in-loop -- one owner at a time keeps the load on Storage flat
    await retryStartOver(run, leftover);
  }
}

function summary(record: SweepRecord): string {
  const g = record.goneOwners;
  const s = record.startOver;
  return [
    `storage sweep: done (${record.dryRun ? 'dry run' : 'deleting'}):`,
    `gone owners ${g.owners} of ${g.found} in ${g.folders} folders${g.refused ? ' REFUSED: too many look gone' : ''}`,
    `(${g.objects} objects, ${g.young} young, ${g.failed} failed);`,
    `Start over ${s.owners} of ${s.found} (${s.objects} objects, ${s.referenced} still named, ${s.failed} failed);`,
    `capped ${record.capped ? 'yes' : 'no'}`,
  ].join(' ');
}

/**
 * One run of the clean-up: see the module comment. Throws only when its record cannot be begun
 * (nothing was touched then); `already_running` while another run holds the record.
 */
export async function runStorageSweep(
  ports: StorageSweepPorts,
  opts: StorageSweepOptions,
): Promise<StorageSweepResult> {
  const limits: StorageSweepLimits = { ...STORAGE_SWEEP_LIMITS, ...opts.limits };
  const clock = opts.clock ?? Date.now;
  // The budget counts from here, before the record begins (STORAGE_SWEEP_LIMITS).
  const startedAtMs = clock();
  const runId = await withinTime(
    async (signal) => ports.db.beginRun(opts.now, opts.dryRun, signal),
    limits.callTimeoutMs,
    () => new SweepTimeoutError('begin', limits.callTimeoutMs),
  );
  if (runId === null) return { status: 'already_running' };
  const run: Run = {
    ports,
    dryRun: opts.dryRun,
    now: opts.now,
    limits,
    clock,
    startedAtMs,
    goneVisited: 0,
    objectsLeft: limits.maxObjects,
    capped: false,
    goneOwners: { folders: 0, found: 0, owners: 0, objects: 0, young: 0, failed: 0, refused: false },
    goneOwnerIds: [],
    startOver: { found: 0, owners: 0, objects: 0, referenced: 0, failed: 0 },
  };
  await sweepGoneOwners(run);
  await sweepStartOverLeftovers(run);
  const record: SweepRecord = {
    dryRun: run.dryRun,
    finishedAt: new Date(opts.now.getTime() + (clock() - run.startedAtMs)),
    goneOwners: run.goneOwners,
    startOver: run.startOver,
    capped: run.capped,
    goneOwnerIds: run.goneOwnerIds,
  };
  const finished = await attempt(
    run,
    'finish',
    async (signal) => {
      await ports.db.finishRun(runId, record, signal);
      return true;
    },
    (error) => {
      ports.onError(new Error(`storage sweep: the run record could not be written (${reason(error)})`));
    },
  );
  ports.log(summary(record));
  return {
    status: 'done',
    dryRun: run.dryRun,
    goneOwners: run.goneOwners,
    startOver: run.startOver,
    capped: run.capped,
    recorded: finished !== null,
  };
}

/** The sweep's Storage: the REST API with the project's secret key (demo-storage.ts). */
export function createSweepStorage(config: Omit<StorageConfig, 'bucket'>): SweepStorage {
  return {
    listRootFolders: async (bucket, signal) => listRootFolders({ ...config, bucket }, { signal }),
    listOwnerObjects: async (bucket, ownerId, signal) =>
      listOwnerObjects({ ...config, bucket }, ownerId, { signal }),
    removeOwnerPaths: async (bucket, ownerId, paths, signal) =>
      removeOwnerPaths({ ...config, bucket }, ownerId, paths, { signal }),
  };
}

/** Who the sweep is in an owner's activity log: the scheduler, as for the hourly jobs (cron.ts). */
function sweepActor(ownerId: string): Actor {
  return { type: 'system', userId: ownerId, id: 'cron.storage_sweep', label: 'Scheduler' };
}

/**
 * The sweep's database: the system functions (system.ts, the raw pool's one home) for what spans
 * owners, and RLS as the owner (withUser, audit) for what is one owner's. `acquireTimeoutMs` bounds
 * the wait for a connection of the two owner transactions.
 */
export function createSweepDb(sql: Sql, opts: { acquireTimeoutMs: number }): SweepDb {
  return {
    beginRun: async (startedAt, dryRun, signal) => beginStorageSweep(sql, { startedAt, dryRun }, { signal }),
    finishRun: async (runId, record, signal) =>
      finishStorageSweep(
        sql,
        runId,
        {
          finishedAt: record.finishedAt,
          counts: { goneOwners: record.goneOwners, startOver: record.startOver },
          capped: record.capped,
          goneOwnerIds: record.goneOwnerIds,
        },
        { signal },
      ),
    absentOwners: async (ids, signal) => absentAuthUsers(sql, ids, { signal }),
    ownerExists: async (ownerId, signal) => authUserExists(sql, ownerId, { signal }),
    startOverLeftovers: async (before, limit, signal) =>
      listStartOverLeftovers(sql, { before, limit }, { signal }),
    referencedPaths: async (ownerId) =>
      withUser(
        sql,
        sweepActor(ownerId),
        async (ctx) => {
          const rows = await ctx.tx<{ storage_path: string }[]>`
            select storage_path from nett.originals where storage_path is not null`;
          return rows.map((r) => r.storage_path);
        },
        { readOnly: true, acquireTimeoutMs: opts.acquireTimeoutMs },
      ),
    recordLeftoversRemoved: async ({ ownerId, failedAt }, removed) =>
      audit(
        sql,
        sweepActor(ownerId),
        {
          action: 'system.start_over_files_removed',
          outcome: 'ok',
          detail: { removed, through: failedAt.toISOString() },
        },
        { acquireTimeoutMs: opts.acquireTimeoutMs },
      ),
  };
}

/**
 * The sweep as the route runs it: Storage over REST, the database above, every call within the
 * default call deadline.
 */
export function createStorageSweep(deps: {
  sql: Sql;
  storage: Omit<StorageConfig, 'bucket'>;
  log: (line: string) => void;
  onError: (error: unknown) => void;
}): (opts: { now: Date; dryRun: boolean }) => Promise<StorageSweepResult> {
  const ports: StorageSweepPorts = {
    storage: createSweepStorage(deps.storage),
    db: createSweepDb(deps.sql, { acquireTimeoutMs: STORAGE_SWEEP_LIMITS.callTimeoutMs }),
    log: deps.log,
    onError: deps.onError,
  };
  return async (opts) => runStorageSweep(ports, opts);
}
