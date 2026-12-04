/**
 * Deterministic lock races (review-26): each side runs in its own transaction, is synced on
 * pg_locks, and can be left parked past deadlock_timeout so Postgres picks the other side as the
 * deadlock victim. Every helper is generic: no rows, no users of its own.
 */
import { vi } from 'vitest';
import type { Ctx, TxSql } from '../../../src/db.ts';
import { asUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { NOW } from './helpers.ts';

export async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 10 },
  );
}

/** Locks this backend is waiting for (row, transaction or advisory). */
async function waitingLocks(pid: number): Promise<number> {
  if (pid === 0) return 0;
  const rows = await testSql()<{ n: number }[]>`
    select count(*)::integer as n from pg_locks where not granted and pid = ${pid}`;
  return rows[0]?.n ?? 0;
}

/** Past the server's deadlock_timeout: a waiter's one deadlock check has run and found no cycle. */
export async function pastDeadlockCheck(): Promise<void> {
  await testSql()`select pg_sleep(extract(epoch from current_setting('deadlock_timeout')::interval) + 0.5)`;
}

/** One side of a race: its backend once it has one, and whether it settled. */
export interface Side {
  pid: number;
  done: boolean;
}

export function side(): Side {
  return { pid: 0, done: false };
}

/** Records the backend `ctx` runs on as `me`'s. */
export async function recordBackend(ctx: Ctx, me: Side): Promise<void> {
  const [row] = await ctx.tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
  me.pid = row?.pid ?? 0;
}

/** Runs `fn` as the user in its own transaction, recording the backend first and `done` however it ends. */
export async function run<T>(user: TestUser, me: Side, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
  try {
    return await asUser(
      user,
      async (ctx) => {
        await recordBackend(ctx, me);
        return fn(ctx);
      },
      { now: NOW },
    );
  } finally {
    me.done = true;
  }
}

/** Until `s` settled or waits on a lock; whether it waits. */
export async function parkedOrDone(s: Side, what: string): Promise<boolean> {
  let parked = false;
  await until(async () => {
    if (s.done) return true;
    parked = (await waitingLocks(s.pid)) > 0;
    return parked;
  }, what);
  return parked;
}

/** A settled promise as a value: its result, or its error's message and SQLSTATE. */
export function outcome(settled: PromiseSettledResult<unknown>): unknown {
  if (settled.status === 'fulfilled') return settled.value;
  const error: unknown = settled.reason;
  if (!(error instanceof Error)) return error;
  const code: unknown = Reflect.get(error, 'code');
  return { error: error.message, code: code ?? null };
}

/** A rejected promise's error message and SQLSTATE; null when it was fulfilled. */
export function failure(settled: PromiseSettledResult<unknown>): unknown {
  return settled.status === 'fulfilled' ? null : outcome(settled);
}

/** Whether a settled promise is a deadlock victim (SQLSTATE 40P01). */
export function deadlockVictim(settled: PromiseSettledResult<unknown>): boolean {
  return (
    settled.status === 'rejected' &&
    settled.reason instanceof Error &&
    Reflect.get(settled.reason, 'code') === '40P01'
  );
}

/** Row locks taken by `lock`, held from outside every user's transaction until `release()`. */
export interface Held {
  ready: () => boolean;
  release: () => void;
  done: Promise<unknown>;
}

export function held(lock: (tx: TxSql) => Promise<unknown>): Held {
  let ready = false;
  let released = false;
  const done = testSql().begin(async (tx) => {
    await lock(tx);
    ready = true;
    await until(() => released, 'the test to release the held row');
  });
  return {
    ready: () => ready,
    release: () => {
      released = true;
    },
    done,
  };
}
