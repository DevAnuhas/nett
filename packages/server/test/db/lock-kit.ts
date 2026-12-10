/**
 * Forcing an interleaving in DB tests instead of hoping for one: a transaction holds rows (or a
 * lock) until the test releases it, and a step waits until Postgres reports a backend blocked on it.
 */
import { sqlState } from '../../src/access.ts';
import { one } from '../../src/db.ts';
import type { Sql, TxSql } from '../../src/db.ts';
import { testSql } from './helpers.ts';

/** How long a step may wait for Postgres to report a backend blocked (well inside the test timeout). */
const BLOCKED_WITHIN_MS = 10_000;

export async function pause(ms: number): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- a plain delay between polls
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The backend waiting on a lock `holder` holds, once Postgres reports one. */
export async function blockedBy(holder: number): Promise<number> {
  const deadline = Date.now() + BLOCKED_WITHIN_MS;
  while (Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- polling until the wait shows
    const rows = await testSql()<{ pid: number }[]>`
      select pid from pg_stat_activity where ${holder}::int = any(pg_blocking_pids(pid))`;
    const [row] = rows;
    if (row !== undefined) return row.pid;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await pause(25);
  }
  throw new Error(`nothing waited on backend ${holder}`);
}

/** A transaction holding rows until released, with its backend's pid. */
export interface Hold {
  pid: number;
  release: () => void;
  done: Promise<unknown>;
}

export async function holdRows(takeLock: (tx: TxSql) => Promise<unknown>): Promise<Hold> {
  const releases: (() => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- released by the test, from outside the transaction
  const held = new Promise<void>((resolve) => {
    releases.push(resolve);
  });
  const lockedWith: ((pid: number) => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- the backend's pid, once the lock is held
  const locked = new Promise<number>((resolve) => {
    lockedWith.push(resolve);
  });
  const done = testSql().begin(async (tx) => {
    const me = one(await tx<{ pid: number }[]>`select pg_backend_pid() as pid`, 'backend');
    await takeLock(tx);
    for (const tell of lockedWith) tell(me.pid);
    await held;
  });
  return {
    pid: await locked,
    release: () => {
      for (const open of releases) open();
    },
    done,
  };
}

/** A connection a test holds a transaction open on. */
export type HeldConnection = Awaited<ReturnType<Sql['reserve']>>;

/** A transaction on its own connection, to hold locks while another call runs: it and its backend. */
export async function openHolder(pool: Sql): Promise<{ holder: HeldConnection; pid: number }> {
  const holder = await pool.reserve();
  await holder`begin`;
  const me = one(await holder<{ pid: number }[]>`select pg_backend_pid() as pid`, 'backend');
  return { holder, pid: me.pid };
}

/** How a call ended: what it returned, or the Postgres error's code. */
export async function settled<T>(work: Promise<T>): Promise<T | string | null> {
  try {
    return await work;
  } catch (error) {
    return sqlState(error);
  }
}
