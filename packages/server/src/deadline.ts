/**
 * A deadline on one piece of work: a database query (db.ts withinDeadline) or a call to Auth or
 * Storage while deleting an account (account-deletion.ts). Pure Web APIs, so it runs in Node and
 * Deno.
 */

/**
 * Runs `work`, giving up after `ms` with the caller's own error (`expired`). The work gets a signal
 * that aborts at the deadline: pass it on (`.signal()` on a query, `signal` on a fetch), so a query
 * still waiting for a connection is withdrawn and a call already sent is cancelled. Work that
 * ignores the signal is still given up on: the race answers at the deadline either way.
 */
export async function withinTime<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  expired: () => Error,
): Promise<T> {
  const late = expired();
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(late);
  }, ms);
  // oxlint-disable-next-line promise/avoid-new -- a timer racing the work: no promise API offers one
  const deadline = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener('abort', () => {
      reject(late);
    });
  });
  try {
    // race subscribes to the work, so its rejection once given up on is handled, not unhandled.
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
