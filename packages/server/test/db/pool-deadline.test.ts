/**
 * A transaction that cannot get a pooled connection in time gives up before it starts
 * (`acquireTimeoutMs`): the caller hears PoolBusyError at once instead of waiting for as long as
 * the pool stays busy, and its use-case never runs, so nothing is half-written. When the queued
 * transaction finally gets a connection it ends at once, and the pool serves the next caller.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, PoolBusyError, withUser } from '../../src/db.ts';
import type { Sql } from '../../src/db.ts';
import { TEST_DATABASE_URL, createTestUser, deleteTestUsers } from './helpers.ts';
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
    // The abandoned transaction got the connection after the holder and ended without running.
    const next = await withUser(sql, actor, async ({ tx }) => {
      const [row] = await tx<{ one: number }[]>`select 1 as one`;
      return row?.one;
    });
    expect({ ran, fast: waited < 2000, next }).toStrictEqual({ ran: [], fast: true, next: 1 });
  });

  it('starts at once when a connection is free, whatever the deadline', async () => {
    const actor = { type: 'web' as const, userId: user.userId };
    await expect(withUser(sql, actor, async () => 'ok', { acquireTimeoutMs: 200 })).resolves.toBe('ok');
  });
});
