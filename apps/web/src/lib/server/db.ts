/** Server-only Postgres pools + blob store registration for the web app. */
import 'server-only';
import { after } from 'next/server';
import { createDb, createSupabaseBlobStore, registerBlobStore } from '@nett/server';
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

/** A single pooled query, given up after `ms` with PoolBusyError (the server package's, D-061). */
export { withinDeadline } from '@nett/server';
