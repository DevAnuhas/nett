/** Server-only Postgres pools + blob store registration for the web app. */
import 'server-only';
import { after } from 'next/server';
import { createDb, createSupabaseBlobStore, PoolBusyError, registerBlobStore } from '@nett/server';
import type { DbOptions, Sql } from '@nett/server';
import { serverEnv } from '@/env';
import { keepAliveWith } from '@/lib/keep-alive';

/**
 * Wrap every piece of work that opens a transaction on these pools, so the instance is not
 * suspended mid-transaction once the response is gone (D-035). Request scope only.
 */
export const keepAlive = keepAliveWith(after);

/**
 * Two pools per instance (D-061), both through the Supavisor transaction pooler:
 *
 * - reads: what a page render needs (the session check, the viewer's profile, each section's
 *   loader), all short. Never queued behind a write.
 * - writes: Server Actions and route handlers, some of which hold a connection for seconds (a
 *   statement import or a question group is many statements in one transaction).
 *
 * With one shared pool of three, Fluid compute's concurrent requests queued page renders behind
 * imports: up to 22 waiting, 5.6 s at worst, at 50 ms per round trip.
 *
 * Only reads get a client query limit: 20 s, above nett_app's 15 s statement_timeout, so while the
 * server answers its own limit comes first (and says what happened); the client one is for a
 * pooler connection gone silent, which would otherwise hold a page until the platform's 300 s. A
 * read-only transaction cut short has no unknown outcome. A write's COMMIT would: writes rely on
 * the server's 15 s.
 */
export const READ_POOL = { max: 4, queryTimeoutMs: 20_000 } as const satisfies DbOptions;
export const WRITE_POOL = { max: 3 } as const satisfies DbOptions;

/**
 * How long work waits for a free connection before giving up and saying so (PoolBusyError: nothing
 * ran). A page section then shows its error state, an action its error, instead of hanging until
 * the platform ends the request at 300 s. Reads: above the worst wait measured under load (5.6 s)
 * and below the e2e 15 s expectation. Writes: above the longest hold measured (9.1 s), so a write
 * waits out one long write ahead of it.
 */
export const READ_ACQUIRE_TIMEOUT_MS = 8000;
export const WRITE_ACQUIRE_TIMEOUT_MS = 15_000;

let writeSql: Sql | null = null;
let readSql: Sql | null = null;

function pool(options: DbOptions): Sql {
  const env = serverEnv();
  registerBlobStore(
    createSupabaseBlobStore({ url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY }),
  );
  return createDb(env.DATABASE_URL, options);
}

/** The write pool: Server Actions and route handlers. */
export function getSql(): Sql {
  writeSql ??= pool(WRITE_POOL);
  return writeSql;
}

/** The read pool: page renders (session check, viewer, section loaders). */
export function getReadSql(): Sql {
  readSql ??= pool(READ_POOL);
  return readSql;
}

/**
 * A single pooled query (not a transaction), given up after `ms` with PoolBusyError. The work gets
 * a signal that aborts at the deadline: pass it to the query (`.signal()`), so one still waiting for
 * a connection is withdrawn, never sent, and one already running is cancelled.
 */
export async function withinDeadline<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const busy = new PoolBusyError(`no database answer within ${ms} ms`);
  const expired = new AbortController();
  const timer = setTimeout(() => {
    expired.abort(busy);
  }, ms);
  // oxlint-disable-next-line promise/avoid-new -- a timer racing the pool: no promise API offers one
  const deadline = new Promise<never>((_resolve, reject) => {
    expired.signal.addEventListener('abort', () => {
      reject(busy);
    });
  });
  try {
    // race subscribes to the work, so its rejection once withdrawn is handled, not unhandled.
    return await Promise.race([work(expired.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
