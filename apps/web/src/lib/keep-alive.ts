/**
 * Keeps a serverless instance alive until a piece of database work settles (D-035).
 *
 * Vercel suspends an instance once it has no response in flight. Work still running then (a
 * section whose render was abandoned, a request the browser cancelled, a loader nobody awaited)
 * froze mid-transaction and left its pooled connection "idle in transaction" until the pooler
 * starved. Registering the promise with the platform's after/waitUntil lets it commit or roll
 * back first. Pure: the scheduler is passed in (Next's `after` in production, a recorder in tests).
 */
export type ScheduleAfterResponse = (task: () => Promise<void>) => void;

export function keepAliveWith(schedule: ScheduleAfterResponse) {
  return async function keepAlive<T>(work: Promise<T>): Promise<T> {
    schedule(async () => {
      try {
        await work;
      } catch {
        // The caller handles the failure; this task only waits for the work to settle.
      }
    });
    return work;
  };
}
