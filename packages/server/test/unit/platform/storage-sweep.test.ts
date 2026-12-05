/**
 * The scheduled clean-up of stored files nothing owns (D-119), against fake Storage and database
 * ports (test/support/storage-sweep-fakes.ts). What it must never do matters most: touch a live
 * owner's folder in part 1, a file younger than the grace period, a file newer than Start over's
 * failed removal, or a file a row still names; delete anything in a dry run; or run past its caps.
 */
import { describe, expect, it } from 'vitest';
import {
  runStorageSweep,
  STORAGE_SWEEP_LIMITS,
  tooManyLookGone,
} from '../../../src/platform/storage-sweep.ts';
import type {
  StorageSweepLimits,
  StorageSweepResult,
  SweepDb,
  SweepStorage,
} from '../../../src/platform/storage-sweep.ts';
import {
  ago,
  DAY,
  fakeSweepDb,
  fakeSweepStorage,
  HOUR,
  NOW,
  owner,
  recordingLog,
} from '../../support/storage-sweep-fakes.ts';

const OLD = ago(3 * DAY);
const NIL = '00000000-0000-0000-0000-000000000000';

/**
 * A live owner whose folder sits beside a test's gone owners, as live owners' folders always do in
 * production: a bucket where every owner folder looks gone is refused (tooManyLookGone).
 */
const BYSTANDER = owner(900);
const BYSTANDER_FILE = `${BYSTANDER}/receipts/kept.jpg`;

/** These files, with the bystander's beside them. */
function beside(objects: Record<string, Date | null>): Record<string, Date | null> {
  return { ...objects, [BYSTANDER_FILE]: OLD };
}

/** The auth users: the bystander and these owners. */
function alive(...ids: string[]): Set<string> {
  return new Set([BYSTANDER, ...ids]);
}

/** These paths and the bystander's, sorted as `left` lists them. */
function withBystander(paths: readonly string[]): string[] {
  return [...paths, BYSTANDER_FILE].toSorted();
}

/** How a test runs the sweep: at NOW unless it says otherwise. */
interface SweepOpts {
  now?: Date;
  dryRun?: boolean;
  limits?: Partial<StorageSweepLimits>;
  clock?: () => number;
}

/** A run clock that moves `ms` each time the database is asked `method`. */
function clockOnDb(method: string, ms: number): { clock: () => number; onCall: (called: string) => void } {
  let at = 0;
  return {
    clock: () => at,
    onCall: (called) => {
      if (called === method) at += ms;
    },
  };
}

/** One run, with the limits given over the defaults; the log comes back with the result. */
async function sweep(
  storage: SweepStorage,
  db: SweepDb,
  opts: SweepOpts = {},
): Promise<{ result: StorageSweepResult; lines: string[]; errors: unknown[] }> {
  const log = recordingLog();
  const result = await runStorageSweep(
    { storage, db, log: log.log, onError: log.onError },
    { now: opts.now ?? NOW, dryRun: opts.dryRun ?? false, limits: opts.limits, clock: opts.clock },
  );
  return { result, lines: log.lines, errors: log.errors };
}

/** The finished result, or a failure naming what came back instead. */
function done(result: StorageSweepResult): Extract<StorageSweepResult, { status: 'done' }> {
  if (result.status !== 'done') throw new Error(`expected a finished run, got ${result.status}`);
  return result;
}

/** A finished run's result (sweep, then done). */
async function finished(
  storage: SweepStorage,
  db: SweepDb,
  opts: SweepOpts = {},
): Promise<Extract<StorageSweepResult, { status: 'done' }>> {
  const { result } = await sweep(storage, db, opts);
  return done(result);
}

/** The messages of logged errors. */
function messages(errors: readonly unknown[]): string[] {
  return errors.map((e) => (e instanceof Error ? e.message : String(e)));
}

/** A bucket's contents, to start another fake Storage from. */
function contentsOf(storage: { buckets: Map<string, Map<string, Date | null>> }, bucket = 'originals') {
  return Object.fromEntries(storage.buckets.get(bucket) ?? new Map<string, Date | null>());
}

/** Five files of one owner, all stored at `at`. */
function fiveFiles(id: string, at: Date): Record<string, Date> {
  return Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${id}/receipts/${String(i)}.jpg`, at]));
}

/** Whether any of `needles` is in `text`. */
function mentionsAny(text: string, needles: readonly string[]): boolean {
  return needles.some((needle) => text.includes(needle));
}

/** Every path left in a bucket, sorted. */
function left(storage: { buckets: Map<string, Map<string, Date | null>> }, bucket = 'originals'): string[] {
  return [...(storage.buckets.get(bucket)?.keys() ?? [])].toSorted();
}

describe('the limits', () => {
  it('wait a day before touching a file, and fit the platform’s 300 s with room to spare', () => {
    const { graceMs, budgetMs, callTimeoutMs } = STORAGE_SWEEP_LIMITS;
    // Worst case: the budget (counted from before the record begins), then one owner of part 2
    // already started (four calls), then the record's finish.
    const worstCaseMs = budgetMs + 4 * callTimeoutMs + callTimeoutMs;
    expect({ graceMs, worstCaseMs }).toStrictEqual({ graceMs: DAY, worstCaseMs: 220_000 });
  });
});

describe('part 1: folders of owners no longer in auth.users', () => {
  it('removes a gone owner’s old files and nothing of a live owner', async () => {
    const gone = owner(1);
    const live = owner(2);
    const storage = fakeSweepStorage({
      originals: {
        [`${gone}/statements/2026/a.csv`]: OLD,
        [`${gone}/receipts/2026/b.jpg`]: OLD,
        [`${live}/statements/2026/c.csv`]: OLD,
      },
    });
    const db = fakeSweepDb({ users: new Set([live]) });
    const { result } = await sweep(storage, db);
    expect({
      left: left(storage),
      goneOwners: done(result).goneOwners,
      listed: storage.calls.filter((c) => c.startsWith('list:')),
      ids: db.records[0]?.goneOwnerIds,
    }).toStrictEqual({
      left: [`${live}/statements/2026/c.csv`],
      goneOwners: { folders: 2, found: 1, owners: 1, objects: 2, young: 0, failed: 0, refused: false },
      // The live owner's folder is never even listed.
      listed: [`list:${gone}`],
      ids: [gone],
    });
  });

  it('keeps a gone owner’s files younger than a day, exactly a day old, or with no time', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({
      originals: beside({
        [`${gone}/receipts/old.jpg`]: ago(DAY + 1),
        [`${gone}/receipts/a-day.jpg`]: ago(DAY),
        [`${gone}/receipts/young.jpg`]: ago(23 * HOUR),
        [`${gone}/receipts/undated.jpg`]: null,
      }),
    });
    const { result } = await sweep(storage, fakeSweepDb({ users: alive() }));
    expect({ left: left(storage), counts: done(result).goneOwners }).toStrictEqual({
      left: withBystander([
        `${gone}/receipts/a-day.jpg`,
        `${gone}/receipts/undated.jpg`,
        `${gone}/receipts/young.jpg`,
      ]),
      counts: { folders: 2, found: 1, owners: 1, objects: 1, young: 3, failed: 0, refused: false },
    });
  });

  it('does not ask about, list or touch a folder that is not a lower-case user id', async () => {
    const upper = owner(7).toUpperCase();
    const storage = fakeSweepStorage({
      originals: {
        'not-a-user/x.csv': OLD,
        [`${upper}/x.csv`]: OLD,
        [`${NIL}/x.csv`]: OLD,
        'file-at-root.csv': OLD,
      },
    });
    const db = fakeSweepDb({ users: new Set() });
    const { result } = await sweep(storage, db);
    expect({
      left: left(storage).length,
      asked: db.askedAbsent.flat(),
      listed: storage.calls.filter((c) => !c.startsWith('root:')),
      found: done(result).goneOwners.found,
    }).toStrictEqual({ left: 4, asked: [], listed: [], found: 0 });
  });

  it('asks again just before deleting: an owner found after all keeps every file', async () => {
    const raced = owner(1);
    const storage = fakeSweepStorage({ originals: beside({ [`${raced}/receipts/a.jpg`]: OLD }) });
    const db = fakeSweepDb({ users: alive(), presentOnRecheck: new Set([raced]) });
    const { result, errors } = await sweep(storage, db);
    expect({
      left: left(storage),
      removeCalls: storage.removeCalls,
      counts: done(result).goneOwners,
      logged: errors.length,
    }).toStrictEqual({
      left: withBystander([`${raced}/receipts/a.jpg`]),
      removeCalls: 0,
      counts: { folders: 2, found: 1, owners: 0, objects: 0, young: 0, failed: 1, refused: false },
      logged: 1,
    });
  });

  it('keeps the files when the check just before deleting cannot answer', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: beside({ [`${gone}/receipts/a.jpg`]: OLD }) });
    const db = fakeSweepDb({ users: alive(), fail: new Set([`ownerExists:${gone}`]) });
    const { result } = await sweep(storage, db);
    expect([left(storage), storage.removeCalls, done(result).goneOwners.failed]).toStrictEqual([
      withBystander([`${gone}/receipts/a.jpg`]),
      0,
      1,
    ]);
  });

  it('sends no check and no delete for a gone owner with only young files', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: beside({ [`${gone}/receipts/a.jpg`]: ago(HOUR) }) });
    const db = fakeSweepDb({ users: alive() });
    const { result } = await sweep(storage, db);
    expect({
      removeCalls: storage.removeCalls,
      checks: db.signals.length,
      counts: done(result).goneOwners,
      ids: db.records[0]?.goneOwnerIds,
    }).toStrictEqual({
      removeCalls: 0,
      // beginRun, absentOwners, startOverLeftovers, finishRun: no ownerExists.
      checks: 4,
      counts: { folders: 2, found: 1, owners: 0, objects: 0, young: 1, failed: 0, refused: false },
      ids: [],
    });
  });

  it('asks about at most 1000 ids per database call', async () => {
    const contents = Object.fromEntries(
      Array.from({ length: 2300 }, (_, i) => [`${owner(i + 1)}/receipts/a.jpg`, OLD]),
    );
    const users = new Set(Array.from({ length: 2300 }, (_, i) => owner(i + 1)));
    const db = fakeSweepDb({ users });
    await sweep(fakeSweepStorage({ originals: contents }), db);
    expect(db.askedAbsent.map((ids) => ids.length)).toStrictEqual([1000, 1000, 300]);
  });
});

describe('part 2: Start over’s leftovers, for owners who still exist', () => {
  it('removes only files stored before the failed removal, never one stored since', async () => {
    const s = owner(1);
    const failedAt = ago(3 * DAY);
    const storage = fakeSweepStorage({
      originals: {
        [`${s}/statements/2026/before.csv`]: ago(4 * DAY),
        [`${s}/statements/2026/since.csv`]: ago(2 * DAY),
        [`${s}/receipts/2026/young.jpg`]: ago(HOUR),
      },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt }] });
    const { result } = await sweep(storage, db);
    expect({ left: left(storage), startOver: done(result).startOver }).toStrictEqual({
      left: [`${s}/receipts/2026/young.jpg`, `${s}/statements/2026/since.csv`],
      startOver: { found: 1, owners: 1, objects: 1, referenced: 0, failed: 0 },
    });
  });

  it('never removes a file a row still names, whatever the letter case', async () => {
    const s = owner(1);
    const named = `${s}/statements/2026/named.csv`;
    const storage = fakeSweepStorage({
      originals: { [named]: ago(4 * DAY), [`${s}/statements/2026/orphan.csv`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({
      users: new Set([s]),
      failures: [{ ownerId: s, failedAt: ago(3 * DAY) }],
      references: new Map([[s, [named.toUpperCase()]]]),
    });
    const { result } = await sweep(storage, db);
    expect({ left: left(storage), startOver: done(result).startOver }).toStrictEqual({
      left: [named],
      startOver: { found: 1, owners: 1, objects: 1, referenced: 1, failed: 0 },
    });
  });

  it('touches only owners with an error row: a live owner without one keeps everything', async () => {
    const s = owner(1);
    const live = owner(2);
    const storage = fakeSweepStorage({
      originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY), [`${live}/receipts/b.jpg`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({ users: new Set([s, live]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    await sweep(storage, db);
    expect({ left: left(storage), listed: storage.calls.filter((c) => c.startsWith('list:')) }).toStrictEqual(
      {
        left: [`${live}/receipts/b.jpg`],
        listed: [`list:${s}`],
      },
    );
  });

  it('records that the leftovers went, so the next run passes the owner by', async () => {
    const s = owner(1);
    const storage = fakeSweepStorage({
      originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY), [`${s}/receipts/b.jpg`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    await sweep(storage, db);
    const second = await sweep(storage, db);
    expect({
      cleared: db.cleared,
      second: done(second.result).startOver,
      listedTwice: storage.calls.filter((c) => c === `list:${s}`).length,
    }).toStrictEqual({
      // The row names the failure it covers, never the time it was written.
      cleared: [{ ownerId: s, removed: 2, through: ago(3 * DAY) }],
      second: { found: 0, owners: 0, objects: 0, referenced: 0, failed: 0 },
      listedTwice: 1,
    });
  });

  it('records the leftovers as gone with 0 when nothing older than the row is left', async () => {
    const s = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${s}/receipts/new.jpg`]: ago(2 * DAY) } });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const { result } = await sweep(storage, db);
    expect({
      removeCalls: storage.removeCalls,
      cleared: db.cleared.map(({ ownerId, removed }) => ({ ownerId, removed })),
      owners: done(result).startOver.owners,
    }).toStrictEqual({ removeCalls: 0, cleared: [{ ownerId: s, removed: 0 }], owners: 1 });
  });

  it('asks only for rows older than the grace period, and for one more than the cap', async () => {
    const db = fakeSweepDb({ users: new Set() });
    await sweep(fakeSweepStorage({ originals: {} }), db, { limits: { maxOwners: 7 } });
    expect(db.askedLeftovers).toStrictEqual([[ago(DAY), 8]]);
  });

  it('a removal that fails records nothing, so the next run tries again', async () => {
    const s = owner(1);
    const storage = fakeSweepStorage(
      { originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY) } },
      { fail: new Set([`remove:${s}`]) },
    );
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const { result, errors } = await sweep(storage, db);
    expect({
      cleared: db.cleared,
      counts: done(result).startOver,
      logged: messages(errors),
    }).toStrictEqual({
      cleared: [],
      counts: { found: 1, owners: 0, objects: 0, referenced: 0, failed: 1 },
      logged: [`storage sweep: Start over’s leftover files of ${s} stayed (storage remove failed: 503)`],
    });
  });

  it('a record that fails to write leaves the files gone and the owner for the next run', async () => {
    const s = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY) } });
    const failing = fakeSweepDb({
      users: new Set([s]),
      failures: [{ ownerId: s, failedAt: ago(3 * DAY) }],
      fail: new Set([`recordLeftoversRemoved:${s}`]),
    });
    const { result } = await sweep(storage, failing);
    expect({ left: left(storage), counts: done(result).startOver }).toStrictEqual({
      left: [],
      counts: { found: 1, owners: 0, objects: 1, referenced: 0, failed: 1 },
    });
  });

  it('a list of the rows still naming files that fails keeps every file', async () => {
    const s = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY) } });
    const db = fakeSweepDb({
      users: new Set([s]),
      failures: [{ ownerId: s, failedAt: ago(3 * DAY) }],
      fail: new Set([`referencedPaths:${s}`]),
    });
    const { result } = await sweep(storage, db);
    expect([left(storage), storage.calls.includes(`list:${s}`), done(result).startOver.failed]).toStrictEqual(
      [[`${s}/receipts/a.jpg`], false, 1],
    );
  });
});

describe('dry run', () => {
  it('deletes nothing, records nothing per owner, and counts what it would remove', async () => {
    const gone = owner(1);
    const s = owner(2);
    const storage = fakeSweepStorage({
      originals: { [`${gone}/receipts/a.jpg`]: OLD, [`${s}/receipts/b.jpg`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const { result } = await sweep(storage, db, { dryRun: true });
    const run = done(result);
    expect({
      left: left(storage).length,
      removeCalls: storage.removeCalls,
      cleared: db.cleared,
      begun: db.begun.map(([, dry]) => dry),
      counts: [run.dryRun, run.goneOwners.objects, run.startOver.objects],
      record: [db.records[0]?.dryRun, db.records[0]?.goneOwnerIds],
    }).toStrictEqual({
      left: 2,
      removeCalls: 0,
      cleared: [],
      begun: [true],
      counts: [true, 1, 1],
      record: [true, [gone]],
    });
  });
});

describe('caps and the time budget', () => {
  it('visits at most maxOwners gone owners per run; later runs take the rest', async () => {
    const contents = Object.fromEntries(
      Array.from({ length: 5 }, (_, i) => [`${owner(i + 1)}/receipts/a.jpg`, OLD]),
    );
    const storage = fakeSweepStorage({ originals: beside(contents) });
    const db = fakeSweepDb({ users: alive() });
    const runs: [number, boolean][] = [];
    for (let i = 0; i < 4; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one daily run after another
      const run = await finished(storage, db, { limits: { maxOwners: 2 } });
      runs.push([run.goneOwners.objects, run.capped]);
    }
    expect(runs).toStrictEqual([
      [2, true],
      [2, true],
      [1, false],
      [0, false],
    ]);
  });

  it('removes at most maxObjects per run across both parts; the next run continues', async () => {
    const gone = owner(1);
    const s = owner(2);
    const storage = fakeSweepStorage({
      originals: { ...fiveFiles(gone, OLD), ...fiveFiles(s, ago(4 * DAY)) },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const first = await finished(storage, db, { limits: { maxObjects: 7 } });
    const afterFirst = { left: left(storage).length, cleared: db.cleared.length };
    const second = await finished(storage, db, { limits: { maxObjects: 7 } });
    expect({
      first: [first.goneOwners.objects, first.startOver.objects, first.startOver.owners, first.capped],
      afterFirst,
      second: [second.goneOwners.objects, second.startOver.objects, second.startOver.owners, second.capped],
      left: left(storage).length,
    }).toStrictEqual({
      first: [5, 2, 0, true],
      // Start over's owner is not marked done while files older than its row are left.
      afterFirst: { left: 3, cleared: 0 },
      second: [0, 3, 1, false],
      left: 0,
    });
  });

  it('removes at most maxObjects of one gone owner’s files; the next run removes the rest', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: beside(fiveFiles(gone, OLD)) });
    const db = fakeSweepDb({ users: alive() });
    const first = await finished(storage, db, { limits: { maxObjects: 3 } });
    const leftAfterFirst = left(storage).length;
    const second = await finished(storage, db, { limits: { maxObjects: 3 } });
    expect({
      first: [first.goneOwners.objects, first.capped],
      leftAfterFirst,
      second: [second.goneOwners.objects, second.capped],
      left: left(storage),
    }).toStrictEqual({ first: [3, true], leftAfterFirst: 3, second: [2, false], left: withBystander([]) });
  });

  it('visits at most maxOwners Start over owners per run', async () => {
    const ids = [owner(1), owner(2), owner(3)];
    const storage = fakeSweepStorage({
      originals: Object.fromEntries(ids.map((id) => [`${id}/receipts/a.jpg`, ago(10 * DAY)])),
    });
    const db = fakeSweepDb({
      users: new Set(ids),
      failures: ids.map((ownerId, i) => ({ ownerId, failedAt: ago((3 + i) * DAY) })),
    });
    const run = await finished(storage, db, { limits: { maxOwners: 2 } });
    // Oldest failure first.
    expect([run.startOver, run.capped, left(storage)]).toStrictEqual([
      { found: 2, owners: 2, objects: 2, referenced: 0, failed: 0 },
      true,
      [`${owner(1)}/receipts/a.jpg`],
    ]);
  });

  it('starts no owner once the time budget is spent, and says the run stopped short', async () => {
    let clock = 0;
    const contents = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`${owner(i + 1)}/receipts/a.jpg`, OLD]),
    );
    // Every Storage call takes 25 s of the run's clock; the budget is 120 s.
    const storage = fakeSweepStorage(
      { originals: beside(contents) },
      {
        onCall: () => {
          clock += 25_000;
        },
      },
    );
    const db = fakeSweepDb({ users: alive() });
    const run = await finished(storage, db, { limits: { budgetMs: 120_000 }, clock: () => clock });
    // root (25 s), then per owner list + remove (50 s): owners start at 25 s and 75 s, not at 125 s.
    expect([run.goneOwners.owners, run.capped, left(storage).length]).toStrictEqual([2, true, 5]);
  });
});

describe('timeouts and failures', () => {
  it('gives every Storage call its own signal and abandons one that does not answer in time', async () => {
    const stuck = owner(1);
    const next = owner(2);
    const storage = fakeSweepStorage(
      { originals: beside({ [`${stuck}/receipts/a.jpg`]: OLD, [`${next}/receipts/b.jpg`]: OLD }) },
      { hang: new Set([`list:${stuck}`]) },
    );
    const { result, errors } = await sweep(storage, fakeSweepDb({ users: alive() }), {
      limits: { callTimeoutMs: 20 },
    });
    const listSignal = storage.signals[storage.calls.indexOf(`list:${stuck}`)];
    expect({
      left: left(storage),
      counts: done(result).goneOwners,
      aborted: listSignal?.aborted,
      distinct: new Set(storage.signals).size === storage.signals.length,
      logged: messages(errors),
    }).toStrictEqual({
      left: withBystander([`${stuck}/receipts/a.jpg`]),
      counts: { folders: 3, found: 2, owners: 1, objects: 1, young: 0, failed: 1, refused: false },
      aborted: true,
      distinct: true,
      logged: [
        `storage sweep: the stored files of gone owner ${stuck} stayed (list: no answer within 20 ms)`,
      ],
    });
  });

  it('abandons a database call that does not answer in time and goes on', async () => {
    const s = owner(1);
    const t = owner(2);
    const storage = fakeSweepStorage({
      originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY), [`${t}/receipts/b.jpg`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({
      users: new Set([s, t]),
      // s's row is the older one, so s is tried first; both files predate their rows.
      failures: [
        { ownerId: s, failedAt: ago(3 * DAY + HOUR) },
        { ownerId: t, failedAt: ago(3 * DAY) },
      ],
      hang: new Set([`referencedPaths:${s}`]),
    });
    const { result } = await sweep(storage, db, { limits: { callTimeoutMs: 20 } });
    expect([done(result).startOver, left(storage)]).toStrictEqual([
      { found: 2, owners: 1, objects: 1, referenced: 0, failed: 1 },
      [`${s}/receipts/a.jpg`],
    ]);
  });

  it('one owner’s failed listing or removal does not stop the others', async () => {
    const [a, b, c] = [owner(1), owner(2), owner(3)];
    const storage = fakeSweepStorage(
      {
        originals: beside({
          [`${a}/receipts/a.jpg`]: OLD,
          [`${b}/receipts/b.jpg`]: OLD,
          [`${c}/receipts/c.jpg`]: OLD,
        }),
      },
      { fail: new Set([`list:${a}`, `remove:${b}`]) },
    );
    const { result, errors } = await sweep(storage, fakeSweepDb({ users: alive() }));
    expect({ left: left(storage), counts: done(result).goneOwners, logged: errors.length }).toStrictEqual({
      left: withBystander([`${a}/receipts/a.jpg`, `${b}/receipts/b.jpg`]),
      counts: { folders: 4, found: 3, owners: 1, objects: 1, young: 0, failed: 2, refused: false },
      logged: 2,
    });
  });

  it('a bucket root that cannot be listed ends part 1 only; Start over’s leftovers still go', async () => {
    const s = owner(1);
    const storage = fakeSweepStorage(
      { originals: { [`${s}/receipts/a.jpg`]: ago(4 * DAY) } },
      { fail: new Set(['root:originals']) },
    );
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const run = await finished(storage, db);
    expect([run.goneOwners.failed, run.startOver.objects, left(storage)]).toStrictEqual([1, 1, []]);
  });

  it('a failed check of who is gone ends part 1 only', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: OLD } });
    const db = fakeSweepDb({ users: new Set(), fail: new Set(['absentOwners']) });
    const run = await finished(storage, db);
    expect([run.goneOwners, left(storage).length]).toStrictEqual([
      { folders: 0, found: 0, owners: 0, objects: 0, young: 0, failed: 1, refused: false },
      1,
    ]);
  });

  it('a list of Start over’s rows that fails ends part 2 only', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: beside({ [`${gone}/receipts/a.jpg`]: OLD }) });
    const db = fakeSweepDb({ users: alive(), fail: new Set(['startOverLeftovers']) });
    const run = await finished(storage, db);
    expect([run.goneOwners.objects, run.startOver.failed, left(storage)]).toStrictEqual([
      1,
      1,
      withBystander([]),
    ]);
  });

  it('a removal that stopped halfway is finished by the next run', async () => {
    const gone = owner(1);
    const contents = Object.fromEntries(
      Array.from({ length: 4 }, (_, i) => [`${gone}/receipts/${String(i)}.jpg`, OLD]),
    );
    const failing = fakeSweepStorage({ originals: beside(contents) }, { failAfter: new Map([[gone, 2]]) });
    const db = fakeSweepDb({ users: alive() });
    const first = await finished(failing, db);
    const healthy = fakeSweepStorage({
      originals: contentsOf(failing),
    });
    const second = await finished(healthy, db);
    expect([
      first.goneOwners.failed,
      left(failing).length,
      second.goneOwners.objects,
      left(healthy),
    ]).toStrictEqual([1, 3, 2, withBystander([])]);
  });
});

describe('idempotence', () => {
  it('a second run after a complete one removes nothing and sends no delete', async () => {
    const gone = owner(1);
    const s = owner(2);
    const storage = fakeSweepStorage({
      originals: {
        [`${gone}/receipts/a.jpg`]: OLD,
        [`${gone}/receipts/young.jpg`]: ago(HOUR),
        [`${s}/receipts/b.jpg`]: ago(4 * DAY),
        [`${s}/receipts/since.jpg`]: ago(2 * DAY),
      },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    await sweep(storage, db);
    const callsBefore = storage.removeCalls;
    const leftBefore = left(storage);
    const second = await finished(storage, db);
    expect({
      removeCalls: storage.removeCalls - callsBefore,
      left: left(storage),
      objects: [second.goneOwners.objects, second.startOver.objects],
    }).toStrictEqual({ removeCalls: 0, left: leftBefore, objects: [0, 0] });
  });
});

describe('the run record', () => {
  it('starts nothing while another run holds the record', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: OLD } });
    const { result } = await sweep(storage, fakeSweepDb({ users: new Set(), running: true }));
    expect([result, storage.calls]).toStrictEqual([{ status: 'already_running' }, []]);
  });

  it('starts nothing when the record cannot be begun', async () => {
    const storage = fakeSweepStorage({ originals: { [`${owner(1)}/receipts/a.jpg`]: OLD } });
    const log = recordingLog();
    await expect(
      runStorageSweep(
        { storage, db: fakeSweepDb({ users: new Set(), fail: new Set(['beginRun']) }), ...log },
        { now: NOW, dryRun: false },
      ),
    ).rejects.toThrow('database beginRun failed');
    expect(storage.calls).toStrictEqual([]);
  });

  it('holds counts, the dry-run flag and part 1’s owner ids: no path, no file name, no live owner', async () => {
    const gone = owner(1);
    const s = owner(2);
    const storage = fakeSweepStorage({
      originals: { [`${gone}/statements/2026/secret-name.csv`]: OLD, [`${s}/receipts/b.jpg`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    await sweep(storage, db);
    const text = JSON.stringify(db.records);
    expect({
      ids: db.records[0]?.goneOwnerIds,
      paths: mentionsAny(text, ['/', 'secret-name', '.jpg']),
      liveOwner: text.includes(s),
      keys: db.records.map((r) => Object.keys(r).toSorted()),
    }).toStrictEqual({
      ids: [gone],
      paths: false,
      liveOwner: false,
      keys: [['capped', 'dryRun', 'finishedAt', 'goneOwnerIds', 'goneOwners', 'startOver']],
    });
  });

  it('a record that cannot be finished is logged, and the counts still come back', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: beside({ [`${gone}/receipts/a.jpg`]: OLD }) });
    const db = fakeSweepDb({ users: alive(), fail: new Set(['finishRun']) });
    const { result, errors } = await sweep(storage, db);
    expect([done(result).recorded, done(result).goneOwners.objects, errors.length]).toStrictEqual([
      false,
      1,
      1,
    ]);
  });

  it('logs one line per gone owner and a summary, and never a path or a live owner', async () => {
    const gone = owner(1);
    const s = owner(2);
    const storage = fakeSweepStorage({
      originals: { [`${gone}/receipts/a.jpg`]: OLD, [`${s}/receipts/b.jpg`]: ago(4 * DAY) },
    });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const { lines } = await sweep(storage, db);
    expect({
      lines,
      leaks: mentionsAny(lines.join('\n'), ['/receipts', s]),
    }).toStrictEqual({
      lines: [
        `storage sweep: gone owner ${gone}: 1 removed, 0 kept for now`,
        'storage sweep: done (deleting): gone owners 1 of 1 in 2 folders (1 objects, 0 young, 0 failed); Start over 1 of 1 (1 objects, 0 still named, 0 failed); capped no',
      ],
      leaks: false,
    });
  });

  it('says what a dry run would remove, in its log too', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: beside({ [`${gone}/receipts/a.jpg`]: OLD }) });
    const { lines } = await sweep(storage, fakeSweepDb({ users: alive() }), { dryRun: true });
    expect(lines).toStrictEqual([
      `storage sweep: gone owner ${gone}: 1 would be removed, 0 kept for now`,
      expect.stringMatching(/^storage sweep: done \(dry run\):/u),
    ]);
  });
});

/** `count` owners with one old file each, numbered from `from`. */
function ownersWithFiles(from: number, count: number): Record<string, Date> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`${owner(from + i)}/receipts/a.jpg`, OLD]),
  );
}

/** `count` owner ids numbered from `from`. */
function ownerIds(from: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => owner(from + i));
}

describe('part 1 refuses when too many owners look gone at once', () => {
  it.each([
    ['nobody asked about', 0, 0, false],
    ['the only folder', 1, 1, true],
    ['every one of three', 3, 3, true],
    ['three of four, under ten folders', 4, 3, false],
    ['half of ten', 10, 5, false],
    ['six of ten', 10, 6, true],
    ['none of ten', 10, 0, false],
    ['fifty of a hundred', 100, 50, false],
    ['fifty-one of a hundred', 100, 51, true],
  ])('%s', (_what, asked, gone, refused) => {
    expect(tooManyLookGone(asked, gone, STORAGE_SWEEP_LIMITS)).toBe(refused);
  });

  it('deletes nothing, names no owner and skips part 2 when every folder looks gone, and says why', async () => {
    const s = owner(50);
    const storage = fakeSweepStorage({ originals: ownersWithFiles(1, 2) });
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const { result, errors } = await sweep(storage, db);
    const run = done(result);
    expect({
      left: left(storage).length,
      removeCalls: storage.removeCalls,
      listed: storage.calls.filter((c) => c.startsWith('list:')),
      leftovers: db.askedLeftovers,
      cleared: db.cleared,
      goneOwners: run.goneOwners,
      record: [db.records[0]?.goneOwners.refused, db.records[0]?.goneOwnerIds],
      logged: messages(errors),
    }).toStrictEqual({
      left: 2,
      removeCalls: 0,
      // Part 2 is skipped: its owner comes from the database, but the files from this Storage.
      listed: [],
      leftovers: [],
      cleared: [],
      goneOwners: { folders: 2, found: 2, owners: 0, objects: 0, young: 0, failed: 0, refused: true },
      record: [true, []],
      logged: [
        'storage sweep: 2 of 2 owner folders in originals look gone, so none is removed: check that the database and Storage are the same project’s',
      ],
    });
  });

  it('refuses more than half of ten or more, and goes ahead at exactly half', async () => {
    const refusedStorage = fakeSweepStorage({ originals: ownersWithFiles(1, 10) });
    const refused = await finished(refusedStorage, fakeSweepDb({ users: new Set(ownerIds(7, 4)) }));
    const halfStorage = fakeSweepStorage({ originals: ownersWithFiles(1, 10) });
    const half = await finished(halfStorage, fakeSweepDb({ users: new Set(ownerIds(6, 5)) }));
    expect({
      refused: [refused.goneOwners.found, refused.goneOwners.refused, left(refusedStorage).length],
      half: [
        half.goneOwners.found,
        half.goneOwners.refused,
        half.goneOwners.objects,
        left(halfStorage).length,
      ],
    }).toStrictEqual({ refused: [6, true, 10], half: [5, false, 5, 5] });
  });

  it('refuses in a dry run too, so the dry run shows what switching deleting on would do', async () => {
    const storage = fakeSweepStorage({ originals: ownersWithFiles(1, 3) });
    const run = await finished(storage, fakeSweepDb({ users: new Set() }), { dryRun: true });
    expect([run.goneOwners.refused, run.goneOwners.objects, run.dryRun]).toStrictEqual([true, 0, true]);
  });

  it('says so in its summary line', async () => {
    const storage = fakeSweepStorage({ originals: ownersWithFiles(1, 2) });
    const { lines } = await sweep(storage, fakeSweepDb({ users: new Set() }));
    expect(lines).toStrictEqual([
      'storage sweep: done (deleting): gone owners 0 of 2 in 2 folders REFUSED: too many look gone (0 objects, 0 young, 0 failed); Start over 0 of 0 (0 objects, 0 still named, 0 failed); capped no',
    ]);
  });
});

describe('the time budget counts every step', () => {
  it('asks no more who-is-gone questions, and leaves Start over for the next run, once it is spent', async () => {
    const ids = ownerIds(1, 2300);
    const storage = fakeSweepStorage({ originals: ownersWithFiles(1, 2300) });
    // Every question about who is gone takes 70 s of the run's clock; the budget is 120 s.
    const time = clockOnDb('absentOwners', 70_000);
    const db = fakeSweepDb({ users: new Set(ids), onCall: time.onCall });
    const run = await finished(storage, db, { limits: { budgetMs: 120_000 }, clock: time.clock });
    expect({
      asked: db.askedAbsent.map((batch) => batch.length),
      leftovers: db.askedLeftovers,
      folders: run.goneOwners.folders,
      capped: run.capped,
    }).toStrictEqual({ asked: [1000, 1000], leftovers: [], folders: 2000, capped: true });
  });

  it('counts the record’s begin: a begin that takes the whole budget starts nothing else', async () => {
    const storage = fakeSweepStorage({ originals: beside({ [`${owner(1)}/receipts/a.jpg`]: OLD }) });
    const time = clockOnDb('beginRun', 130_000);
    const db = fakeSweepDb({ users: alive(), onCall: time.onCall });
    const run = await finished(storage, db, { limits: { budgetMs: 120_000 }, clock: time.clock });
    expect([storage.calls, db.askedLeftovers, run.capped, db.records.length]).toStrictEqual([
      [],
      [],
      true,
      1,
    ]);
  });
});

describe('part 2 marks leftovers done only when every file asked for went', () => {
  it('writes no cleared row when Storage removed fewer than asked; the next run writes it', async () => {
    const s = owner(1);
    const kept = `${s}/receipts/a.jpg`;
    const vanished = `${s}/receipts/b.jpg`;
    const storage = fakeSweepStorage(
      { originals: { [kept]: ago(4 * DAY), [vanished]: ago(4 * DAY) } },
      { vanish: new Set([vanished]) },
    );
    const db = fakeSweepDb({ users: new Set([s]), failures: [{ ownerId: s, failedAt: ago(3 * DAY) }] });
    const first = await finished(storage, db);
    const clearedAfterFirst = db.cleared.length;
    const second = await finished(storage, db);
    expect({
      first: [first.startOver.objects, first.startOver.owners, first.startOver.failed],
      clearedAfterFirst,
      second: [second.startOver.objects, second.startOver.owners],
      cleared: db.cleared.map((c) => c.removed),
    }).toStrictEqual({ first: [1, 0, 0], clearedAfterFirst: 0, second: [0, 1], cleared: [0] });
  });

  it('a later failure of Start over is retried after an earlier one is cleared', async () => {
    const s = owner(1);
    const between = `${s}/statements/2026/between.csv`;
    const storage = fakeSweepStorage({
      originals: { [`${s}/statements/2026/before.csv`]: ago(5 * DAY), [between]: ago(3 * DAY) },
    });
    const db = fakeSweepDb({
      users: new Set([s]),
      failures: [
        { ownerId: s, failedAt: ago(4 * DAY) },
        { ownerId: s, failedAt: ago(2 * HOUR) },
      ],
    });
    const today = await finished(storage, db);
    const leftToday = left(storage);
    const tomorrow = await finished(storage, db, { now: new Date(NOW.getTime() + DAY) });
    expect({
      today: today.startOver.objects,
      leftToday,
      tomorrow: tomorrow.startOver.objects,
      left: left(storage),
      through: db.cleared.map((c) => c.through),
    }).toStrictEqual({
      today: 1,
      leftToday: [between],
      tomorrow: 1,
      left: [],
      through: [ago(4 * DAY), ago(2 * HOUR)],
    });
  });
});
