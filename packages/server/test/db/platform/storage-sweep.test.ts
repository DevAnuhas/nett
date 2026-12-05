/**
 * The scheduled clean-up of stored files nothing owns (D-119), under the real schema: who is gone
 * (nett.auth_users_absent), Start over's uncleared failures (nett.start_over_leftovers), the rows
 * that still name a file (through RLS), the cleared row, and the run record. Then one run end to end
 * against the real database and a fake Storage: a live owner's folder is never listed.
 *
 * Users are this file's own (createTestUser), deleted in afterAll. Audit rows are written far in the
 * past, so a query bounded by `before` sees no other file's rows, and results are filtered to this
 * file's users anyway. The run record is project-wide: its tests run in a transaction that is always
 * rolled back (as supabase_admin, which may read the table), and the end-to-end run keeps its record
 * in memory, so no test leaves a row behind.
 */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { createSweepDb, createSweepStorage, runStorageSweep } from '../../../src/platform/storage-sweep.ts';
import type { StartOverLeftover, SweepRecord } from '../../../src/platform/storage-sweep.ts';
import {
  absentAuthUsers,
  beginStorageSweep,
  finishStorageSweep,
  listStartOverLeftovers,
} from '../../../src/system.ts';
import { fakeStorage, STORAGE_CONFIG } from '../../support/fake-storage.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from './outcomes.ts';

const DAY = 86_400_000;

/** Midnight UTC on `day` of January `year`: each test writes in a window of its own. */
function january(year: number, day: number): Date {
  return new Date(Date.UTC(year, 0, day));
}

/** How a call ended: 'ok', or the SQLSTATE (or error name) it failed with. */
async function outcome(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** A finished run's record, as the sweep writes it. */
function finishedAt(at: Date, goneOwnerIds: string[] = []) {
  return {
    finishedAt: at,
    counts: { goneOwners: { found: 1, owners: 1, objects: 2, young: 0, failed: 0 } },
    capped: false,
    goneOwnerIds,
  };
}

class RollbackError extends Error {
  override name = 'RollbackError';
}

/** Writes one audit row for `user` at `at` (the database's own clock is not the test's). */
async function auditRow(
  user: TestUser,
  row: { action: string; outcome: 'ok' | 'denied' | 'error'; at: Date; detail?: Record<string, unknown> },
): Promise<void> {
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
    values (${user.userId}, 'web', ${row.action}, ${row.outcome}, ${testSql().json(row.detail ?? {})}, ${row.at})`;
}

/** A stored statement row naming `path`, as an import writes it. */
async function originalNaming(user: TestUser, path: string): Promise<void> {
  await testSql()`
    insert into nett.originals (owner_id, kind, fingerprint, received_at, storage_path, file_name, via)
    values (${user.userId}, 'statement', ${crypto.randomUUID()}, now(), ${path}, 'statement.csv', 'test')`;
}

/** Start over's leftovers before `before`, only for `users`, as [user index, failedAt ISO]. */
async function leftoversOf(
  users: readonly TestUser[],
  before: Date,
  limit = 1000,
): Promise<[number, string][]> {
  const rows = await listStartOverLeftovers(testSql(), { before, limit });
  const index = new Map(users.map((u, i) => [u.userId, i]));
  return rows
    .filter((r) => index.has(r.ownerId))
    .map((r) => [index.get(r.ownerId) ?? -1, r.failedAt.toISOString()]);
}

/** Begins a run, failing the test when another run holds the record. */
async function begun(tx: TxSql, startedAt: Date, dryRun = true): Promise<string> {
  const id = await beginStorageSweep(tx, { startedAt, dryRun });
  if (id === null) throw new Error('another run holds the record');
  return id;
}

/** Wraps the stubbed Storage so each listing's prefix is recorded. */
function recordListings(): string[] {
  const storage = globalThis.fetch;
  const listed: string[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    const prefix: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'prefix') : undefined;
    if (typeof prefix === 'string') listed.push(prefix);
    return storage(input, init);
  });
  return listed;
}

/** The one leftover listed for `user` before `before`, failing the test when there is none. */
async function onlyLeftoverOf(user: TestUser, before: Date): Promise<StartOverLeftover> {
  const rows = await listStartOverLeftovers(testSql(), { before, limit: 1000 });
  const mine = rows.filter((r) => r.ownerId === user.userId);
  if (mine.length !== 1 || mine[0] === undefined) {
    throw new Error(`expected one leftover, got ${mine.length}`);
  }
  return mine[0];
}

/** The SQLSTATE a signed-in user gets for `query` ('ok' when it ran). */
async function asUserCode(user: TestUser, query: string): Promise<string> {
  try {
    await asUser(user, async (ctx) => ctx.tx.unsafe(query));
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

describe('storage sweep: who is gone', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('answers only ids no auth user has, in the order asked: never a live owner', async () => {
    const live = await createTestUser('sweep-live');
    const deleted = await createTestUser('sweep-deleted');
    users.push(live, deleted);
    await deleteTestUsers(deleted);
    const neverUser = crypto.randomUUID();
    await expect(
      absentAuthUsers(testSql(), [neverUser, live.userId, deleted.userId, neverUser.toUpperCase()]),
    ).resolves.toStrictEqual([neverUser, deleted.userId, neverUser.toUpperCase()]);
  });

  it('asks nothing for no ids, and refuses more than 1000 or one that is not a uuid', async () => {
    const tooMany = Array.from({ length: 1001 }, () => crypto.randomUUID());
    await expect(absentAuthUsers(testSql(), [])).resolves.toStrictEqual([]);
    await expect(absentAuthUsers(testSql(), tooMany)).rejects.toThrow(RangeError);
    await expect(absentAuthUsers(testSql(), ['../'])).rejects.toThrow(RangeError);
  });

  it('refuses more than 1000 ids in the database too', async () => {
    const tooMany = Array.from({ length: 1001 }, () => crypto.randomUUID());
    await expect(outcome(testSql()`select nett.auth_users_absent(${tooMany}::uuid[])`)).resolves.toBe(
      '22023',
    );
  });
});

describe('storage sweep: Start over’s failed removals', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function user(): Promise<TestUser> {
    const made = await createTestUser('sweep-leftover');
    users.push(made);
    return made;
  }

  it('lists each owner’s last error row not yet cleaned up, and nothing else', async () => {
    const [web, app, cleared, again, ok, other, tooNew] = [
      await user(),
      await user(),
      await user(),
      await user(),
      await user(),
      await user(),
      await user(),
    ];
    await auditRow(web, { action: 'web.start_over_files', outcome: 'error', at: january(1991, 2) });
    await auditRow(app, { action: 'app.reset_workspace_files', outcome: 'error', at: january(1991, 3) });
    await auditRow(app, { action: 'app.reset_workspace_files', outcome: 'error', at: january(1991, 5) });
    await auditRow(cleared, { action: 'web.start_over_files', outcome: 'error', at: january(1991, 2) });
    // A cleared row covers the failure it names (`through`), not the ones after it.
    await auditRow(cleared, {
      action: 'system.start_over_files_removed',
      outcome: 'ok',
      at: january(1991, 4),
      detail: { removed: 1, through: january(1991, 2).toISOString() },
    });
    await auditRow(again, { action: 'web.start_over_files', outcome: 'error', at: january(1991, 2) });
    await auditRow(again, {
      action: 'system.start_over_files_removed',
      outcome: 'ok',
      at: january(1991, 4),
      detail: { removed: 1, through: january(1991, 2).toISOString() },
    });
    await auditRow(again, { action: 'web.start_over_files', outcome: 'error', at: january(1991, 6) });
    await auditRow(ok, { action: 'web.start_over_files', outcome: 'ok', at: january(1991, 2) });
    await auditRow(other, { action: 'web.start_over', outcome: 'error', at: january(1991, 2) });
    await auditRow(tooNew, { action: 'web.start_over_files', outcome: 'error', at: january(1991, 20) });
    const all = [web, app, cleared, again, ok, other, tooNew];
    await expect(leftoversOf(all, january(1991, 10))).resolves.toStrictEqual([
      [0, january(1991, 2).toISOString()],
      [1, january(1991, 5).toISOString()],
      [3, january(1991, 6).toISOString()],
    ]);
  });

  it('does not list an owner whose account is gone (their rows went with it)', async () => {
    const gone = await user();
    await auditRow(gone, { action: 'web.start_over_files', outcome: 'error', at: january(1992, 2) });
    await deleteTestUsers(gone);
    await expect(leftoversOf([gone], january(1992, 10))).resolves.toStrictEqual([]);
  });

  it('answers the oldest first, at most `limit`', async () => {
    // The earliest window of this file: older than any other test's rows, so the limit reaches them first.
    const [a, b, c] = [await user(), await user(), await user()];
    await auditRow(a, { action: 'web.start_over_files', outcome: 'error', at: january(1971, 4) });
    await auditRow(b, { action: 'web.start_over_files', outcome: 'error', at: january(1971, 2) });
    await auditRow(c, { action: 'app.reset_workspace_files', outcome: 'error', at: january(1971, 3) });
    await expect(leftoversOf([a, b, c], january(1971, 10), 2)).resolves.toStrictEqual([
      [1, january(1971, 2).toISOString()],
      [2, january(1971, 3).toISOString()],
    ]);
  });

  it('refuses a limit outside 1 to 1000, here and in the database', async () => {
    const before = new Date(Date.UTC(1990, 0, 1));
    await expect(listStartOverLeftovers(testSql(), { before, limit: 0 })).rejects.toThrow(RangeError);
    await expect(listStartOverLeftovers(testSql(), { before, limit: 1001 })).rejects.toThrow(RangeError);
    await expect(outcome(testSql()`select * from nett.start_over_leftovers(${before}, 0)`)).resolves.toBe(
      '22023',
    );
  });

  it('reads only the owner’s own rows that name files, and the cleared row takes them off the list', async () => {
    const [owner, neighbour] = [await user(), await user()];
    await originalNaming(owner, `${owner.userId}/statements/1993/kept.csv`);
    await originalNaming(neighbour, `${neighbour.userId}/statements/1993/theirs.csv`);
    await auditRow(owner, { action: 'web.start_over_files', outcome: 'error', at: january(1993, 2) });
    const db = createSweepDb(testSql(), { acquireTimeoutMs: 5000 });
    const { signal } = new AbortController();
    const named = await db.referencedPaths(owner.userId, signal);
    const listedBefore = await leftoversOf([owner], new Date());
    await db.recordLeftoversRemoved({ ownerId: owner.userId, failedAt: january(1993, 2) }, 3, signal);
    const cleared = await testSql()<
      { actor_type: string; actor_label: string; outcome: string; detail: unknown }[]
    >`
      select actor_type::text, actor_label, outcome, detail from nett.audit_log
      where owner_id = ${owner.userId} and action = 'system.start_over_files_removed'`;
    expect({
      named,
      listedBefore: listedBefore.length,
      listedAfter: await leftoversOf([owner], new Date()),
      cleared: [...cleared],
    }).toStrictEqual({
      named: [`${owner.userId}/statements/1993/kept.csv`],
      listedBefore: 1,
      listedAfter: [],
      cleared: [
        {
          actor_type: 'system',
          actor_label: 'Scheduler',
          outcome: 'ok',
          detail: { removed: 3, through: january(1993, 2).toISOString() },
        },
      ],
    });
  });

  it('a cleared row without a well-formed time hides nothing', async () => {
    const [missing, garbled, numeric] = [await user(), await user(), await user()];
    for (const owner of [missing, garbled, numeric]) {
      // oxlint-disable-next-line no-await-in-loop -- one owner's rows after another
      await auditRow(owner, { action: 'web.start_over_files', outcome: 'error', at: january(1994, 2) });
    }
    const cleared = {
      action: 'system.start_over_files_removed',
      outcome: 'ok',
      at: january(1994, 3),
    } as const;
    await auditRow(missing, { ...cleared, detail: { removed: 1 } });
    await auditRow(garbled, { ...cleared, detail: { removed: 1, through: 'not a time' } });
    await auditRow(numeric, { ...cleared, detail: { removed: 1, through: 1 } });
    // All three fail at one instant, so the function orders them by owner id: compare without order.
    const listed = await leftoversOf([missing, garbled, numeric], january(1994, 10));
    expect(listed.toSorted(([a], [b]) => a - b)).toStrictEqual([
      [0, january(1994, 2).toISOString()],
      [1, january(1994, 2).toISOString()],
      [2, january(1994, 2).toISOString()],
    ]);
  });

  it('answers to the millisecond, and a row cleared through that answer covers the failure', async () => {
    const owner = await user();
    // Postgres keeps microseconds; JavaScript holds milliseconds.
    await testSql()`
      insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
      values (${owner.userId}, 'web', 'web.start_over_files', 'error', '{}'::jsonb,
              '1995-01-02 03:04:05.678912+00')`;
    const listed = await onlyLeftoverOf(owner, january(1995, 10));
    const db = createSweepDb(testSql(), { acquireTimeoutMs: 5000 });
    await db.recordLeftoversRemoved(listed, 0, new AbortController().signal);
    expect({
      failedAt: listed.failedAt.toISOString(),
      after: await leftoversOf([owner], january(1995, 10)),
    }).toStrictEqual({ failedAt: '1995-01-02T03:04:05.678Z', after: [] });
  });
});

describe('storage sweep: the run record', () => {
  const users: TestUser[] = [];
  let admin: Sql | null = null;

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin?.end({ timeout: 5 });
  });

  /** Runs `fn` as supabase_admin (who may read the table) in a transaction that is always rolled back. */
  async function inRollback<T>(fn: (tx: TxSql) => Promise<T>): Promise<T> {
    admin ??= supabaseAdminSql();
    let result: T | undefined;
    try {
      await admin.begin(async (tx) => {
        // Another run's committed rows, if any, are not this test's: start from an empty record.
        await tx`delete from nett.storage_sweeps`;
        result = await fn(tx);
        throw new RollbackError();
      });
    } catch (error) {
      if (!(error instanceof RollbackError)) throw error;
    }
    if (result === undefined) throw new Error('nothing returned');
    return result;
  }

  it('holds off a second run while one is unfinished, but not one the platform cut off', async () => {
    const at = new Date(Date.UTC(2091, 0, 1, 3, 7));
    const minutes = (n: number): Date => new Date(at.getTime() + n * 60_000);
    const result = await inRollback(async (tx) => {
      const first = await beginStorageSweep(tx, { startedAt: at, dryRun: true });
      const meanwhile = await beginStorageSweep(tx, { startedAt: minutes(5), dryRun: false });
      const later = await beginStorageSweep(tx, { startedAt: minutes(16), dryRun: false });
      return { first: typeof first, meanwhile, later: typeof later };
    });
    expect(result).toStrictEqual({ first: 'string', meanwhile: null, later: 'string' });
  });

  it('keeps counts and part 1’s owner ids once finished, and lets the next run begin', async () => {
    const at = new Date(Date.UTC(2091, 1, 1, 3, 7));
    const gone = crypto.randomUUID();
    const result = await inRollback(async (tx) => {
      const id = await begun(tx, at);
      await finishStorageSweep(tx, id, finishedAt(new Date(at.getTime() + 60_000), [gone]));
      const rows = await tx<
        { dry_run: boolean; counts: unknown; capped: boolean; gone_owner_ids: string[] }[]
      >`
        select dry_run, counts, capped, gone_owner_ids::text[] as gone_owner_ids from nett.storage_sweeps where id = ${id}`;
      const next = await beginStorageSweep(tx, {
        startedAt: new Date(at.getTime() + 120_000),
        dryRun: false,
      });
      return { rows: [...rows], next: typeof next };
    });
    expect(result).toStrictEqual({
      rows: [
        {
          dry_run: true,
          counts: { goneOwners: { found: 1, owners: 1, objects: 2, young: 0, failed: 0 } },
          capped: false,
          gone_owner_ids: [gone],
        },
      ],
      next: 'string',
    });
  });

  it('refuses to finish a run twice, or one it does not know', async () => {
    const at = new Date(Date.UTC(2091, 2, 1, 3, 7));
    const codes = await inRollback(async (tx) => {
      const id = await begun(tx, at);
      await finishStorageSweep(tx, id, finishedAt(at));
      const twice = await outcome(tx.savepoint(async (sp) => finishStorageSweep(sp, id, finishedAt(at))));
      const unknown = await outcome(
        tx.savepoint(async (sp) => finishStorageSweep(sp, crypto.randomUUID(), finishedAt(at))),
      );
      return [twice, unknown];
    });
    expect(codes).toStrictEqual(['55000', '55000']);
  });

  it('prunes records older than 30 days when a run begins', async () => {
    const at = new Date(Date.UTC(2091, 3, 1, 3, 7));
    const ago = (days: number): Date => new Date(at.getTime() - days * DAY);
    const left = await inRollback(async (tx) => {
      await tx`insert into nett.storage_sweeps (started_at, dry_run) values (${ago(31)}, true), (${ago(29)}, true)`;
      await beginStorageSweep(tx, { startedAt: at, dryRun: true });
      const rows = await tx<
        { started_at: Date }[]
      >`select started_at from nett.storage_sweeps order by started_at`;
      return rows.map((r) => r.started_at.toISOString());
    });
    expect(left).toStrictEqual([ago(29).toISOString(), at.toISOString()]);
  });

  it('is unreachable for a signed-in user, and the runtime role reaches it only through its functions', async () => {
    const user = await createTestUser('sweep-record');
    users.push(user);
    const [privileges] = await testSql()<
      { app_select: boolean; app_execute: boolean; rls: boolean; no_policies: boolean }[]
    >`
      select
        has_table_privilege('nett_app', 'nett.storage_sweeps', 'select') as app_select,
        has_function_privilege('nett_app', 'nett.begin_storage_sweep(timestamptz, boolean)', 'execute')
          and has_function_privilege('nett_app', 'nett.finish_storage_sweep(uuid, timestamptz, jsonb, uuid[], boolean)', 'execute')
          and has_function_privilege('nett_app', 'nett.auth_users_absent(uuid[])', 'execute')
          and has_function_privilege('nett_app', 'nett.start_over_leftovers(timestamptz, integer)', 'execute') as app_execute,
        (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'nett.storage_sweeps'::regclass) as rls,
        (select count(*) = 0 from pg_policies where schemaname = 'nett' and tablename = 'storage_sweeps') as no_policies`;
    const codes = await Promise.all([
      asUserCode(user, 'select * from nett.storage_sweeps'),
      asUserCode(user, `select nett.begin_storage_sweep(now(), true)`),
      asUserCode(user, `select * from nett.start_over_leftovers(now(), 10)`),
      asUserCode(user, `select nett.auth_users_absent(array[gen_random_uuid()])`),
    ]);
    expect({ privileges, codes }).toStrictEqual({
      privileges: { app_select: false, app_execute: true, rls: true, no_policies: true },
      codes: ['42501', '42501', '42501', '42501'],
    });
  });
});

describe('storage sweep: one run, end to end', () => {
  const users: TestUser[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('removes a gone owner’s and Start over’s leftovers, and never lists a live owner’s folder', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 40 * DAY).toISOString();
    const live = await createTestUser('sweep-e2e-live');
    const gone = await createTestUser('sweep-e2e-gone');
    const restarted = await createTestUser('sweep-e2e-start-over');
    users.push(live, gone, restarted);
    await deleteTestUsers(gone);
    // Start over failed 30 days ago (far older than any other file's rows, which are minutes old).
    await auditRow(restarted, {
      action: 'web.start_over_files',
      outcome: 'error',
      at: new Date(now.getTime() - 30 * DAY),
      detail: { error: 'storage_failed' },
    });
    const named = `${restarted.userId}/statements/2026/named.csv`;
    await originalNaming(restarted, named);
    const since = `${restarted.userId}/statements/2026/since.csv`;
    const files = {
      live: `${live.userId}/statements/2026/live.csv`,
      gone: `${gone.userId}/receipts/2026/late.jpg`,
      leftover: `${restarted.userId}/statements/2026/leftover.csv`,
    };
    const store = fakeStorage([files.live, files.gone, files.leftover, named, since], {
      storedAt: new Map([
        [files.live, old],
        [files.gone, old],
        [files.leftover, old],
        [named, old],
        [since, new Date(now.getTime() - 10 * DAY).toISOString()],
      ]),
    });
    const listed = recordListings();
    // The record stays in memory: the real one is project-wide (its own tests above).
    const records: SweepRecord[] = [];
    const real = createSweepDb(testSql(), { acquireTimeoutMs: 5000 });
    const db = {
      ...real,
      // Part 2 sees only this test's owners: other files' Start over rows are theirs.
      startOverLeftovers: async (before: Date, limit: number, signal: AbortSignal) => {
        const all = await real.startOverLeftovers(before, 1000, signal);
        return all.filter((l) => l.ownerId === restarted.userId).slice(0, limit);
      },
      beginRun: async () => 'run-e2e',
      finishRun: async (_id: string, record: SweepRecord) => {
        records.push(record);
      },
    };
    const errors: unknown[] = [];
    const lines: string[] = [];
    const result = await runStorageSweep(
      {
        storage: createSweepStorage(STORAGE_CONFIG),
        db,
        log: (line) => {
          lines.push(line);
        },
        onError: (error) => {
          errors.push(error);
        },
      },
      { now, dryRun: false },
    );
    expect({
      left: [...store.objects].toSorted(),
      liveListed: listed.some((prefix) => prefix.startsWith(live.userId)),
      goneOwnerIds: records[0]?.goneOwnerIds,
      leftoversAfter: await leftoversOf([restarted], now),
      status: result.status,
      errors,
      goneLine: lines.includes(`storage sweep: gone owner ${gone.userId}: 1 removed, 0 kept for now`),
    }).toStrictEqual({
      left: [files.live, named, since].toSorted(),
      liveListed: false,
      goneOwnerIds: [gone.userId],
      leftoversAfter: [],
      status: 'done',
      errors: [],
      goneLine: true,
    });
  });
});
