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
});
