/**
 * SMS ingest endpoint (ARCHITECTURE.md §8.2). A thin adapter: everything (auth, limits, OTP drop,
 * rate limit, audit) lives in packages/server/src/platform/ingest-http.ts, tested in Node.
 */
import { createDb } from '@nett/server/db.ts';
import { createIngestHandler } from '@nett/server/platform/ingest-http.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
const sql = createDb(env.SUPABASE_DB_URL, { max: 2 });

Deno.serve(createIngestHandler({ sql }));
