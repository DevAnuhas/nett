/**
 * A deadline on any one piece of work (deadline.ts): a database query (withinDeadline, D-061) or a
 * call to Auth or Storage while deleting an account (D-107). At the deadline the work's signal
 * aborts, so a fetch or query is cancelled, and the caller hears its own error.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withinTime } from '../../src/deadline.ts';

class LateError extends Error {
  override name = 'LateError';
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

/** Work that never settles, like a call whose connection went silent. */
async function never(): Promise<never> {
  // oxlint-disable-next-line promise/avoid-new -- a promise nobody settles, on purpose
  return new Promise<never>(() => {
    // Never settles.
  });
}

/** Work that fails after `ms`, like a call that answers with an error once nobody is waiting. */
async function failsAfter(ms: number, error: Error): Promise<never> {
  // oxlint-disable-next-line promise/avoid-new -- a timer that settles later, on purpose
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
  throw error;
}

describe('withinTime', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers with the work done in time and leaves its signal alone', async () => {
    const signals: AbortSignal[] = [];
    const answer = await withinTime(
      async (signal) => {
        signals.push(signal);
        return 'done';
      },
      1000,
      () => new LateError('late'),
    );
    expect([answer, signals.map((s) => s.aborted)]).toStrictEqual(['done', [false]]);
  });

  it('gives up at the deadline with the caller’s error, and aborts the work’s signal', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const outcome = failureOf(
      withinTime(
        async (signal) => {
          signals.push(signal);
          return never();
        },
        2000,
        () => new LateError('Auth did not answer within 2000 ms'),
      ),
    );
    await vi.advanceTimersByTimeAsync(1999);
    const before = signals.map((s) => s.aborted);
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect({
      before,
      late: error instanceof LateError,
      after: signals.map((s) => s.aborted),
    }).toStrictEqual({ before: [false], late: true, after: [true] });
  });

  it('passes the work’s own failure through, before the deadline', async () => {
    const failure = new Error('storage delete failed: 500');
    await expect(
      withinTime(
        async () => {
          throw failure;
        },
        1000,
        () => new LateError('late'),
      ),
    ).rejects.toBe(failure);
  });

  it('clears its timer once the work is done, so nothing is left waiting', async () => {
    vi.useFakeTimers();
    await withinTime(
      async () => 'done',
      60_000,
      () => new LateError('late'),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears its timer when the work fails before the deadline', async () => {
    vi.useFakeTimers();
    const failure = new Error('storage delete failed: 500');
    const error = await failureOf(
      withinTime(
        async () => {
          throw failure;
        },
        60_000,
        () => new LateError('late'),
      ),
    );
    expect([error, vi.getTimerCount()]).toStrictEqual([failure, 0]);
  });

  it('stays given up when the work fails after the deadline, and that late failure is handled', async () => {
    vi.useFakeTimers();
    const outcome = failureOf(
      withinTime(
        async () => failsAfter(3000, new Error('too late to matter')),
        2000,
        () => new LateError('late'),
      ),
    );
    await vi.advanceTimersByTimeAsync(2000);
    const error = await outcome;
    // The work now fails with nobody waiting: the race already subscribed, so it is not unhandled.
    await vi.advanceTimersByTimeAsync(1000);
    expect([error instanceof LateError, vi.getTimerCount()]).toStrictEqual([true, 0]);
  });
});
