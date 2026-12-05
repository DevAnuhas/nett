/**
 * A run where part 1 refused (every owner folder looked gone: the database and Storage may not be
 * one project's) must not mark Start over's failures done either. Part 2's owners come from the
 * database, but their files are listed in the same Storage part 1 just distrusted: an empty listing
 * there proves nothing, and a cleared row written on it hides the owner's real leftovers for good.
 */
import { describe, expect, it } from 'vitest';
import { runStorageSweep } from '../../../src/platform/storage-sweep.ts';
import {
  ago,
  DAY,
  fakeSweepDb,
  fakeSweepStorage,
  NOW,
  owner,
  recordingLog,
} from '../../support/storage-sweep-fakes.ts';

describe('a run whose part 1 refused', () => {
  it('writes no cleared row for a Start over failure, so a later run still retries it', async () => {
    const live = owner(1);
    // Storage holds only folders the database does not know: another project's, by the look of it.
    const storage = fakeSweepStorage({
      originals: {
        [`${owner(501)}/receipts/a.jpg`]: ago(3 * DAY),
        [`${owner(502)}/receipts/b.jpg`]: ago(3 * DAY),
      },
    });
    const db = fakeSweepDb({ users: new Set([live]), failures: [{ ownerId: live, failedAt: ago(2 * DAY) }] });
    const log = recordingLog();
    await runStorageSweep({ storage, db, log: log.log, onError: log.onError }, { now: NOW, dryRun: false });
    expect({
      refused: db.records[0]?.goneOwners.refused,
      removed: storage.removed,
      cleared: db.cleared,
    }).toStrictEqual({ refused: true, removed: [], cleared: [] });
  });
});
