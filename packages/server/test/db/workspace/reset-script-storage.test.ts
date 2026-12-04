/**
 * scripts/reset-workspace.ts and the owner's stored files, against a fake Storage
 * (test/support/fake-storage.ts): files go only once the reset has committed, never on a dry run or
 * a refused run; only the owner's go; and the report says what Storage really removed, so the
 * operator hears about any file left. Each test owns its users.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { needsAttention, runWorkspaceReset } from '../../../../../scripts/lib/reset/run.ts';
import type { ResetOptions } from '../../../../../scripts/lib/reset/run.ts';
import { fakeStorage, STORAGE_CONFIG } from '../../support/fake-storage.ts';
import type { StorageFaults } from '../../support/fake-storage.ts';
import { deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { counts, smsOnlyOwner } from './reset-kit.ts';

/** SMS from 1 Nov are kept; Nett counts from 15 Nov. */
const OPTIONS = {
  keepSmsSince: '2026-11-01T00:00:00.000Z',
  trackFrom: '2026-11-15',
  restoreAccounts: true,
} as const;

async function reset(user: TestUser, options: Omit<ResetOptions, 'owner'>) {
  return runWorkspaceReset(testSql(), { owner: user.userId, ...options }, STORAGE_CONFIG);
}

/** The owner's start day as another connection sees it: set only once the reset has committed. */
async function committedTrackFrom(user: TestUser): Promise<string | null> {
  const [row] = await testSql()<{ track_from: string | null }[]>`
    select track_from::text as track_from from nett.profiles where owner_id = ${user.userId}`;
  return row?.track_from ?? null;
}

/** A statement file and a receipt photo of the owner's, and someone else's statement file. */
function filesOf(owner: string): { mine: string[]; theirs: string } {
  return {
    mine: [
      `${owner}/statements/2026/${crypto.randomUUID()}.csv`,
      `${owner}/receipts/2026/${crypto.randomUUID()}.jpg`,
    ],
    theirs: `${crypto.randomUUID()}/statements/2026/${crypto.randomUUID()}.csv`,
  };
}

/** The owner's files and someone else's in a fake bucket; what the database showed at each delete. */
function bucket(user: TestUser, extra: readonly string[] = [], faults: StorageFaults = {}) {
  const { mine, theirs } = filesOf(user.userId);
  const seenAtDelete: (string | null)[] = [];
  const store = fakeStorage([...mine, theirs, ...extra], {
    ...faults,
    beforeDelete: async () => {
      seenAtDelete.push(await committedTrackFrom(user));
    },
  });
  return { store, theirs, seenAtDelete };
}

describe('reset-workspace script: stored files', () => {
  const users: TestUser[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<Awaited<ReturnType<typeof smsOnlyOwner>>> {
    const made = await smsOnlyOwner(label);
    users.push(made.ledger.user);
    return made;
  }

  it('a dry run counts the owner’s files and deletes none', async () => {
    const { ledger } = await owner('files-dry');
    const { store, seenAtDelete } = bucket(ledger.user);
    const report = await reset(ledger.user, { ...OPTIONS, apply: false });
    expect({
      mode: report.mode,
      storageObjects: report.storageObjects,
      deleted: report.storageDeleted,
      files: store.objects.size,
      deletes: seenAtDelete,
    }).toStrictEqual({ mode: 'dry-run', storageObjects: 2, deleted: undefined, files: 3, deletes: [] });
  });

  it('apply removes the owner’s files only after the reset committed, and no one else’s', async () => {
    const { ledger } = await owner('files-apply');
    const { store, theirs, seenAtDelete } = bucket(ledger.user);
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    expect({
      mode: report.mode,
      storageObjects: report.storageObjects,
      storageDeleted: report.storageDeleted,
      storageNotRemoved: report.storageNotRemoved,
      attention: needsAttention(report),
      // Every delete saw the new start day from another connection: the reset had committed.
      seenAtDelete,
      left: [...store.objects],
    }).toStrictEqual({
      mode: 'applied',
      storageObjects: 2,
      storageDeleted: 2,
      storageNotRemoved: 0,
      attention: false,
      seenAtDelete: [OPTIONS.trackFrom],
      left: [theirs],
    });
  });

  it('a refused apply deletes no file and changes nothing', async () => {
    const { ledger } = await owner('files-refused');
    // A kept SMS whose account is archived would not come back: --apply refuses.
    await testSql()`update nett.accounts set archived_at = now() where id = ${ledger.sampath}`;
    const before = await counts(ledger.user);
    const { store, seenAtDelete } = bucket(ledger.user);
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    expect({
      mode: report.mode,
      files: store.objects.size,
      deletes: seenAtDelete,
      counts: await counts(ledger.user),
    }).toStrictEqual({ mode: 'refused', files: 3, deletes: [], counts: before });
  });

  it('a storage failure after the commit is reported for the operator; the reset stays', async () => {
    const { ledger } = await owner('files-failed');
    const { store } = bucket(ledger.user, [], { failDelete: 1 });
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    expect({
      mode: report.mode,
      storageDeleted: report.storageDeleted,
      storageFailed: report.storageFailed,
      attention: needsAttention(report),
      trackFrom: await committedTrackFrom(ledger.user),
      files: store.objects.size,
    }).toStrictEqual({
      mode: 'applied',
      storageDeleted: null,
      storageFailed: true,
      attention: true,
      trackFrom: OPTIONS.trackFrom,
      files: 3,
    });
  });

  it('a listed file Storage did not remove is reported, and the run needs the operator', async () => {
    const { ledger } = await owner('files-short');
    // Listed with the owner's folder (Storage matches folders in any case), but not the owner's
    // exact name, so the delete skips it.
    const variant = `${ledger.user.userId.toUpperCase()}/receipts/2026/variant.jpg`;
    const { store } = bucket(ledger.user, [variant]);
    const report = await reset(ledger.user, { ...OPTIONS, apply: true });
    expect({
      storageObjects: report.storageObjects,
      storageDeleted: report.storageDeleted,
      storageNotRemoved: report.storageNotRemoved,
      attention: needsAttention(report),
      variantLeft: store.objects.has(variant),
    }).toStrictEqual({
      storageObjects: 3,
      storageDeleted: 2,
      storageNotRemoved: 1,
      attention: true,
      variantLeft: true,
    });
  });
});
