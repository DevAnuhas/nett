/**
 * The scheduled clean-up of stored files nothing owns (D-119), against fake Storage and database
 * ports (test/support/storage-sweep-fakes.ts). What it must never do matters most: touch a live
 * owner's folder in part 1, a file younger than the grace period, a file newer than Start over's
 * failed removal, or a file a row still names; delete anything in a dry run; or run past its caps.
 */
import { describe, expect, it } from 'vitest';
import { runStorageSweep, STORAGE_SWEEP_LIMITS } from '../../../src/platform/storage-sweep.ts';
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

/** One run, with the limits given over the defaults; the log comes back with the result. */
async function sweep(
  storage: SweepStorage,
  db: SweepDb,
  opts: { dryRun?: boolean; limits?: Partial<StorageSweepLimits>; clock?: () => number } = {},
): Promise<{ result: StorageSweepResult; lines: string[]; errors: unknown[] }> {
  const log = recordingLog();
  const result = await runStorageSweep(
    { storage, db, log: log.log, onError: log.onError },
    { now: NOW, dryRun: opts.dryRun ?? false, limits: opts.limits, clock: opts.clock },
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
  opts: { dryRun?: boolean; limits?: Partial<StorageSweepLimits>; clock?: () => number } = {},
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
    // Worst case: the budget, then one owner already started (four calls), then the record.
    const worstCaseMs = budgetMs + 4 * callTimeoutMs + callTimeoutMs;
    expect({ graceMs, fits: worstCaseMs <= 240_000 }).toStrictEqual({ graceMs: DAY, fits: true });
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
      goneOwners: { found: 1, owners: 1, objects: 2, young: 0, failed: 0 },
      // The live owner's folder is never even listed.
      listed: [`list:${gone}`],
      ids: [gone],
    });
  });

  it('keeps a gone owner’s files younger than a day, exactly a day old, or with no time', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({
      originals: {
        [`${gone}/receipts/old.jpg`]: ago(DAY + 1),
        [`${gone}/receipts/a-day.jpg`]: ago(DAY),
        [`${gone}/receipts/young.jpg`]: ago(23 * HOUR),
        [`${gone}/receipts/undated.jpg`]: null,
      },
    });
    const { result } = await sweep(storage, fakeSweepDb({ users: new Set() }));
    expect({ left: left(storage), counts: done(result).goneOwners }).toStrictEqual({
      left: [`${gone}/receipts/a-day.jpg`, `${gone}/receipts/undated.jpg`, `${gone}/receipts/young.jpg`],
      counts: { found: 1, owners: 1, objects: 1, young: 3, failed: 0 },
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
    const storage = fakeSweepStorage({ originals: { [`${raced}/receipts/a.jpg`]: OLD } });
    const db = fakeSweepDb({ users: new Set(), presentOnRecheck: new Set([raced]) });
    const { result, errors } = await sweep(storage, db);
    expect({
      left: left(storage),
      removeCalls: storage.removeCalls,
      counts: done(result).goneOwners,
      logged: errors.length,
    }).toStrictEqual({
      left: [`${raced}/receipts/a.jpg`],
      removeCalls: 0,
      counts: { found: 1, owners: 0, objects: 0, young: 0, failed: 1 },
      logged: 1,
    });
  });

  it('keeps the files when the check just before deleting cannot answer', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: OLD } });
    const db = fakeSweepDb({ users: new Set(), fail: new Set([`ownerExists:${gone}`]) });
    const { result } = await sweep(storage, db);
    expect([left(storage), storage.removeCalls, done(result).goneOwners.failed]).toStrictEqual([
      [`${gone}/receipts/a.jpg`],
      0,
      1,
    ]);
  });

  it('sends no check and no delete for a gone owner with only young files', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: ago(HOUR) } });
    const db = fakeSweepDb({ users: new Set() });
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
      counts: { found: 1, owners: 0, objects: 0, young: 1, failed: 0 },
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
      cleared: db.cleared.map(({ ownerId, removed }) => ({ ownerId, removed })),
      second: done(second.result).startOver,
      listedTwice: storage.calls.filter((c) => c === `list:${s}`).length,
    }).toStrictEqual({
      cleared: [{ ownerId: s, removed: 2 }],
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
    const storage = fakeSweepStorage({ originals: contents });
    const db = fakeSweepDb({ users: new Set() });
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
    const storage = fakeSweepStorage({ originals: fiveFiles(gone, OLD) });
    const db = fakeSweepDb({ users: new Set() });
    const first = await finished(storage, db, { limits: { maxObjects: 3 } });
    const leftAfterFirst = left(storage).length;
    const second = await finished(storage, db, { limits: { maxObjects: 3 } });
    expect({
      first: [first.goneOwners.objects, first.capped],
      leftAfterFirst,
      second: [second.goneOwners.objects, second.capped],
      left: left(storage),
    }).toStrictEqual({ first: [3, true], leftAfterFirst: 2, second: [2, false], left: [] });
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
      { originals: contents },
      {
        onCall: () => {
          clock += 25_000;
        },
      },
    );
    const db = fakeSweepDb({ users: new Set() });
    const run = await finished(storage, db, { limits: { budgetMs: 120_000 }, clock: () => clock });
    // root (25 s), then per owner list + remove (50 s): owners start at 25 s and 75 s, not at 125 s.
    expect([run.goneOwners.owners, run.capped, left(storage).length]).toStrictEqual([2, true, 4]);
  });
});

describe('timeouts and failures', () => {
  it('gives every Storage call its own signal and abandons one that does not answer in time', async () => {
    const stuck = owner(1);
    const next = owner(2);
    const storage = fakeSweepStorage(
      { originals: { [`${stuck}/receipts/a.jpg`]: OLD, [`${next}/receipts/b.jpg`]: OLD } },
      { hang: new Set([`list:${stuck}`]) },
    );
    const { result, errors } = await sweep(storage, fakeSweepDb({ users: new Set() }), {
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
      left: [`${stuck}/receipts/a.jpg`],
      counts: { found: 2, owners: 1, objects: 1, young: 0, failed: 1 },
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
        originals: {
          [`${a}/receipts/a.jpg`]: OLD,
          [`${b}/receipts/b.jpg`]: OLD,
          [`${c}/receipts/c.jpg`]: OLD,
        },
      },
      { fail: new Set([`list:${a}`, `remove:${b}`]) },
    );
    const { result, errors } = await sweep(storage, fakeSweepDb({ users: new Set() }));
    expect({ left: left(storage), counts: done(result).goneOwners, logged: errors.length }).toStrictEqual({
      left: [`${a}/receipts/a.jpg`, `${b}/receipts/b.jpg`],
      counts: { found: 3, owners: 1, objects: 1, young: 0, failed: 2 },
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
      { found: 0, owners: 0, objects: 0, young: 0, failed: 1 },
      1,
    ]);
  });

  it('a list of Start over’s rows that fails ends part 2 only', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: OLD } });
    const db = fakeSweepDb({ users: new Set(), fail: new Set(['startOverLeftovers']) });
    const run = await finished(storage, db);
    expect([run.goneOwners.objects, run.startOver.failed, left(storage)]).toStrictEqual([1, 1, []]);
  });

  it('a removal that stopped halfway is finished by the next run', async () => {
    const gone = owner(1);
    const contents = Object.fromEntries(
      Array.from({ length: 4 }, (_, i) => [`${gone}/receipts/${String(i)}.jpg`, OLD]),
    );
    const failing = fakeSweepStorage({ originals: contents }, { failAfter: new Map([[gone, 2]]) });
    const db = fakeSweepDb({ users: new Set() });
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
    ]).toStrictEqual([1, 2, 2, []]);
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
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: OLD } });
    const db = fakeSweepDb({ users: new Set(), fail: new Set(['finishRun']) });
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
        'storage sweep: done (deleting): gone owners 1 of 1 (1 objects, 0 young, 0 failed); Start over 1 of 1 (1 objects, 0 still named, 0 failed); capped no',
      ],
      leaks: false,
    });
  });

  it('says what a dry run would remove, in its log too', async () => {
    const gone = owner(1);
    const storage = fakeSweepStorage({ originals: { [`${gone}/receipts/a.jpg`]: OLD } });
    const { lines } = await sweep(storage, fakeSweepDb({ users: new Set() }), { dryRun: true });
    expect(lines).toStrictEqual([
      `storage sweep: gone owner ${gone}: 1 would be removed, 0 kept for now`,
      expect.stringMatching(/^storage sweep: done \(dry run\):/u),
    ]);
  });
});
