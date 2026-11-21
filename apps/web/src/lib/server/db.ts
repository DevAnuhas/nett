/** Server-only Postgres pool + blob store registration for the web app. */
import 'server-only';
import { createDb, createSupabaseBlobStore, registerBlobStore } from '@nett/server';
import type { Sql } from '@nett/server';
import { serverEnv } from '@/env';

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
