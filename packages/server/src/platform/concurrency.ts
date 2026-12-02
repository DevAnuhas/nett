/** Small concurrency helpers (runtime-agnostic). */

/**
 * Maps `items` through `fn` with at most `limit` calls in flight. Results keep the input order.
 * Rejects with the first rejection (calls already running still finish); callers that must not
 * fail catch inside `fn`.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError(`limit must be a positive whole number: ${limit}`);
  }
  const results: R[] = [];
  // One iterator shared by every worker: each item is taken exactly once.
  const queue = items.entries();
  async function worker(): Promise<void> {
    for (const [index, item] of queue) {
      // oxlint-disable-next-line no-await-in-loop -- each worker runs its share one at a time
      results[index] = await fn(item, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => worker()));
  return results;
}
