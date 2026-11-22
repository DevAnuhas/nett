/** mapLimit: order kept, never more than `limit` calls in flight, every item mapped exactly once. */
import { array, assert, asyncProperty, integer } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mapLimit } from '../../../src/platform/concurrency.ts';

/** Yields once, so every call already started is in flight before any finishes. */
async function tick(): Promise<void> {
  await Promise.resolve();
}

describe('mapLimit', () => {
  it('maps every item once, in input order, with at most `limit` in flight', async () => {
    await assert(
      asyncProperty(
        array(integer(), { maxLength: 30 }),
        integer({ min: 1, max: 8 }),
        async (items, limit) => {
          let inFlight = 0;
          let peak = 0;
          const calls: number[] = [];
          const out = await mapLimit(items, limit, async (item, index) => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            calls.push(index);
            await tick();
            inFlight -= 1;
            return item * 2;
          });
          expect(out).toStrictEqual(items.map((x) => x * 2));
          expect(calls.toSorted((a, b) => a - b)).toStrictEqual(items.map((_, i) => i));
          expect(peak).toBe(Math.min(limit, items.length));
        },
      ),
      { numRuns: 30 },
    );
  });

  it('returns an empty array for no items without calling fn', async () => {
    let called = false;
    await expect(
      mapLimit([], 3, async () => {
        called = true;
        return 1;
      }),
    ).resolves.toStrictEqual([]);
    expect(called).toBe(false);
  });

  it('rejects with the first failure', async () => {
    const calls = [
      async () => 1,
      async () => {
        throw new Error('boom');
      },
      async () => 3,
    ];
    await expect(mapLimit(calls, 2, async (call) => call())).rejects.toThrow('boom');
  });

  it('refuses a limit that is not a positive whole number', async () => {
    const results = await Promise.allSettled(
      [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY].map(async (limit) =>
        mapLimit([1], limit, async (x) => x),
      ),
    );
    expect(results.map((r) => r.status)).toStrictEqual(results.map(() => 'rejected'));
  });
});
