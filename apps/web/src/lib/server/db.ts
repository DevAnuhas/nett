/** Server-only Postgres pool + blob store registration for the web app. */
import 'server-only';
import { after } from 'next/server';
import { createDb, createSupabaseBlobStore, registerBlobStore } from '@nett/server';
import type { Sql } from '@nett/server';
import { serverEnv } from '@/env';
import { keepAliveWith } from '@/lib/keep-alive';

/**
 * Wrap every piece of work that opens a transaction on this pool, so the instance is not
 * suspended mid-transaction once the response is gone (D-035). Request scope only.
 */
export const keepAlive = keepAliveWith(after);

let sql: Sql | null = null;

/** One small pool per server instance (Supavisor transaction pooler; prepare disabled in createDb). */
export function getSql(): Sql {
  if (sql === null) {
    const env = serverEnv();
    registerBlobStore(
      createSupabaseBlobStore({ url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY }),
    );
    sql = createDb(env.DATABASE_URL, { max: 3 });
  }
  return sql;
}
