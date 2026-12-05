/**
 * Part 2's cleared row (D-119) must cover only the failed removal it retried. A second failure of
 * Start over that is younger than the grace period when a run clears an older one is not that
 * run's to clear: its leftovers (files stored between the two failures) are still to go, and a
 * later run must retry it. The fake database answers as nett.start_over_leftovers does (a cleared
 * row at or after an error row takes that error row off the list).
 */
import { describe, expect, it } from 'vitest';
import { runStorageSweep } from '../../../src/platform/storage-sweep.ts';
import type { SweepDb, SweepStorage } from '../../../src/platform/storage-sweep.ts';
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

/** Every path left in the originals bucket, sorted. */
function left(storage: { buckets: Map<string, Map<string, Date | null>> }): string[] {
  return [...(storage.buckets.get('originals')?.keys() ?? [])].toSorted();
}

async function runAt(now: Date, storage: SweepStorage, db: SweepDb): Promise<void> {
  const log = recordingLog();
  await runStorageSweep({ storage, db, log: log.log, onError: log.onError }, { now, dryRun: false });
}

describe('part 2: the cleared row covers only the failure it retried', () => {
  it('a Start over failure younger than a day when an older one is cleared is still retried later', async () => {
    const s = owner(1);
    const firstFailure = ago(3 * DAY);
    const secondFailure = ago(2 * HOUR);
    const beforeFirst = `${s}/statements/2026/before-first.csv`;
    // Imported after the first Start over, then left behind when the second one's removal failed.
    const betweenFailures = `${s}/statements/2026/between-failures.csv`;
    const afterSecond = `${s}/statements/2026/after-second.csv`;
    const storage = fakeSweepStorage({
      originals: {
        [beforeFirst]: ago(4 * DAY),
        [betweenFailures]: ago(2 * DAY),
        [afterSecond]: ago(HOUR),
      },
    });
    const db = fakeSweepDb({
      users: new Set([s]),
      failures: [
        { ownerId: s, failedAt: firstFailure },
        { ownerId: s, failedAt: secondFailure },
      ],
      references: new Map([[s, [afterSecond]]]),
    });
    await runAt(NOW, storage, db);
    await runAt(new Date(NOW.getTime() + DAY), storage, db);
    await runAt(new Date(NOW.getTime() + 2 * DAY), storage, db);
    expect(left(storage)).toStrictEqual([afterSecond]);
  });
});
