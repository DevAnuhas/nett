/**
 * A transaction that cannot get a pooled connection in time gives up before it starts
 * (`acquireTimeoutMs`): the caller hears PoolBusyError at once instead of waiting for as long as
 * the pool stays busy, and its use-case never runs, so nothing is half-written. It leaves the
 * pool's queue, so it never takes a connection from those still waiting; one that got its
 * connection just as the deadline passed ends without running. The pool serves the next caller.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node; a real wait, not a faked clock
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { audited, createDb, PoolBusyError, withUser } from '../../src/db.ts';
import type { Sql } from '../../src/db.ts';
import { TEST_DATABASE_URL, createTestUser, deleteTestUsers, testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

/** A promise and the function that settles it. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  const out: { resolve?: () => void } = {};
  // oxlint-disable-next-line promise/avoid-new -- a gate the test opens by hand
  const promise = new Promise<void>((resolve) => {
    out.resolve = resolve;
  });
  return {
    promise,
    resolve: () => {
      out.resolve?.();
    },
  };
}

/** 'ran', or 'busy' when it gave up on the pool (anything else: what it was rejected with). */
async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ran';
  } catch (error) {
    return error instanceof PoolBusyError ? 'busy' : String(error);
  }
}

/**
 * A postgres.js debug hook (called as each query is sent) that counts BEGINs and moves the faked
 * clock on by `ms` the moment the second one is on the wire: the late transaction's, sent as it got
 * the connection the first one released.
 */
function passDeadlineOnSecondBegin(ms: number): {
  debug: (connection: number, query: string) => void;
  begins: () => number;
} {
  let begins = 0;
  return {
    debug: (_connection, query) => {
      if (query.trim().toLowerCase() !== 'begin') return;
      begins += 1;
      if (begins === 2) vi.advanceTimersByTime(ms);
    },
    begins: () => begins,
  };
}

/** A transaction that holds the pool's only connection until `release` is called. */
function holdOnlyConnection(sql: Sql): {
  held: Promise<unknown>;
  release: () => void;
  acquired: Promise<void>;
} {
  const gate = deferred();
  const taken = deferred();
  const held = sql.begin(async () => {
    taken.resolve();
    await gate.promise;
  });
  return { held, release: gate.resolve, acquired: taken.promise };
}

describe('acquireTimeoutMs', () => {
  let sql: Sql;
  let user: TestUser;

  beforeAll(async () => {
    sql = createDb(TEST_DATABASE_URL, { max: 1 });
    user = await createTestUser('pool-deadline');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await deleteTestUsers(user);
  });

  it('gives up waiting for a busy pool in time, runs nothing, and the pool recovers', async () => {
    const actor = { type: 'web' as const, userId: user.userId };
    const holder = holdOnlyConnection(sql);
    await holder.acquired;
    const ran: string[] = [];
    const started = performance.now();
    const waiting = withUser(
      sql,
      actor,
      async () => {
        ran.push('use-case');
        return 'done';
      },
      { acquireTimeoutMs: 200 },
    );
    await expect(waiting).rejects.toBeInstanceOf(PoolBusyError);
    const waited = performance.now() - started;
    holder.release();
    await holder.held;
    // The abandoned transaction is gone: the next caller gets the connection the holder released.
    const next = await withUser(sql, actor, async ({ tx }) => {
      const [row] = await tx<{ one: number }[]>`select 1 as one`;
      return row?.one;
    });
    expect({ ran, fast: waited < 2000, next }).toStrictEqual({ ran: [], fast: true, next: 1 });
  });

  it('takes the abandoned transaction out of the queue: it never gets a connection or sends anything', async () => {
    // A queued transaction left behind would still take a connection when one frees, for a BEGIN and
    // a ROLLBACK, ahead of the callers still waiting: the busier the pool, the more of them.
    const sent: string[] = [];
    const watched = postgres(TEST_DATABASE_URL, {
      max: 1,
      prepare: false,
      debug: (_connection, query) => {
        sent.push(query.trim().toLowerCase());
      },
    });
    try {
      const actor = { type: 'web' as const, userId: user.userId };
      const holder = holdOnlyConnection(watched);
      await holder.acquired;
      const late = withUser(watched, actor, async () => 'never', { acquireTimeoutMs: 100 });
      await expect(late).rejects.toBeInstanceOf(PoolBusyError);
      holder.release();
      await holder.held;
      await withUser(watched, actor, async () => 'next');
      // The holder's transaction and the next caller's: none for the one that gave up.
      expect(sent.filter((q) => ['begin', 'commit', 'rollback'].includes(q))).toStrictEqual([
        'begin',
        'commit',
        'begin',
        'commit',
      ]);
    } finally {
      await watched.end({ timeout: 5 });
    }
  });

  it('ends a transaction that got its connection just as the deadline passed, without running it', async () => {
    // The pool can no longer take it back once its BEGIN is on the wire: only the check at the top
    // of the transaction stops the use-case from running after its caller was told it did not.
    const clock = passDeadlineOnSecondBegin(1000);
    const watched = postgres(TEST_DATABASE_URL, { max: 1, prepare: false, debug: clock.debug });
    try {
      const actor = { type: 'web' as const, userId: user.userId };
      const holder = holdOnlyConnection(watched);
      await holder.acquired;
      // Only the deadline's timer is faked; the pool was created first and keeps real timers.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const ran: string[] = [];
      const outcome = outcomeOf(
        withUser(
          watched,
          actor,
          async () => {
            ran.push('use-case');
          },
          { acquireTimeoutMs: 1000 },
        ),
      );
      holder.release();
      await holder.held;
      const next = await withUser(watched, actor, async ({ tx }) => {
        const [row] = await tx<{ one: number }[]>`select 1 as one`;
        return row?.one;
      });
      expect({ outcome: await outcome, ran, begins: clock.begins(), next }).toStrictEqual({
        outcome: 'busy',
        ran: [],
        begins: 3,
        next: 1,
      });
    } finally {
      vi.useRealTimers();
      await watched.end({ timeout: 5 });
    }
  });

  /** The audit rows `action` left for the test user. */
  async function auditRows(action: string): Promise<{ outcome: string; error: unknown }[]> {
    const rows = await testSql()<{ outcome: string; error: unknown }[]>`
      select outcome, detail->'error' as error from nett.audit_log
      where owner_id = ${user.userId} and action = ${action}`;
    return rows.map((row) => ({ outcome: row.outcome, error: row.error }));
  }

  // A write that gave up on a busy pool already waited out its whole deadline (15 s on the web).
  // Its error row is best effort: it gets a short wait of its own, never that deadline a second time.
  it("gives the error row after PoolBusyError a short wait, not the call's whole deadline again", async () => {
    const pool = createDb(TEST_DATABASE_URL, { max: 1 });
    try {
      const actor = { type: 'web' as const, userId: user.userId };
      const holder = holdOnlyConnection(pool);
      await holder.acquired;
      // Only the deadlines' timers are faked; the pool was created first and keeps real timers.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const outcome = outcomeOf(
        audited(pool, actor, { action: 'test.busy_short', acquireTimeoutMs: 15_000 }, async () => 'never'),
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.advanceTimersByTimeAsync(2000);
      vi.useRealTimers();
      // The pool is still held: only the error row's own short wait can have ended the call by now.
      const early = await Promise.race([outcome, sleep(1000, 'still waiting')]);
      holder.release();
      await holder.held;
      expect({ early, rows: await auditRows('test.busy_short') }).toStrictEqual({ early: 'busy', rows: [] });
    } finally {
      vi.useRealTimers();
      await pool.end({ timeout: 5 });
    }
  });

  it('still writes the error row when the pool frees within that short wait', async () => {
    const pool = createDb(TEST_DATABASE_URL, { max: 1 });
    try {
      const actor = { type: 'web' as const, userId: user.userId };
      const holder = holdOnlyConnection(pool);
      await holder.acquired;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const outcome = outcomeOf(
        audited(pool, actor, { action: 'test.busy_kept', acquireTimeoutMs: 15_000 }, async () => 'never'),
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.advanceTimersByTimeAsync(1000);
      vi.useRealTimers();
      holder.release();
      await holder.held;
      expect({ outcome: await outcome, rows: await auditRows('test.busy_kept') }).toStrictEqual({
        outcome: 'busy',
        rows: [{ outcome: 'error', error: 'PoolBusyError' }],
      });
    } finally {
      vi.useRealTimers();
      await pool.end({ timeout: 5 });
    }
  });

  it('starts at once when a connection is free, whatever the deadline', async () => {
    const actor = { type: 'web' as const, userId: user.userId };
    await expect(withUser(sql, actor, async () => 'ok', { acquireTimeoutMs: 200 })).resolves.toBe('ok');
  });
});
