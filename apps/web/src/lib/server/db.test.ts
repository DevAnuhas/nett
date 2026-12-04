/**
 * The web app's two pools and the deadline on a single pooled query (D-061). A query that misses
 * its deadline is withdrawn (its signal aborts), so it never runs later on a connection that the
 * requests still waiting need. Only reads get a client query limit: a read-only transaction cut
 * short has no unknown outcome, a write's COMMIT would.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PoolBusyError } from '@nett/server';
import { READ_POOL, WRITE_POOL, withinDeadline } from './db.ts';

/** Work that never settles, like a query whose connection went silent. */
async function never(): Promise<never> {
  // oxlint-disable-next-line promise/avoid-new -- a promise nobody settles, on purpose
  return new Promise<never>(() => {
    // Never settles.
  });
}

/** What `work` was rejected with, or null when it was not. */
async function failureOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

describe('withinDeadline', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers with the work done in time and leaves its signal alone', async () => {
    const signals: AbortSignal[] = [];
    const answer = await withinDeadline(async (signal) => {
      signals.push(signal);
      return 'active';
    }, 1000);
    expect({ answer, aborted: signals.map((s) => s.aborted) }).toStrictEqual({
      answer: 'active',
      aborted: [false],
    });
  });

  it('gives up at the deadline with PoolBusyError and aborts the work, so a queued query is withdrawn', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const outcome = failureOf(
      withinDeadline(async (signal) => {
        signals.push(signal);
        return never();
      }, 8000),
    );
    await vi.advanceTimersByTimeAsync(7999);
    const beforeDeadline = signals.map((s) => s.aborted);
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect({
      beforeDeadline,
      busy: error instanceof PoolBusyError,
      after: signals.map((s) => s.aborted),
    }).toStrictEqual({
      beforeDeadline: [false],
      busy: true,
      after: [true],
    });
  });
});

describe('the pools', () => {
  it('give reads a client query limit above the server’s 15 s statement limit, and writes none', () => {
    expect({ read: READ_POOL.queryTimeoutMs, writeHasOne: 'queryTimeoutMs' in WRITE_POOL }).toStrictEqual({
      read: 20_000,
      writeHasOne: false,
    });
  });
});
