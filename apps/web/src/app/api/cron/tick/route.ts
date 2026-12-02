/**
 * Hourly scheduler tick (ARCHITECTURE.md §8.5), called by pg_cron through pg_net with
 * `Authorization: Bearer <CRON_SECRET>`. Logic: packages/server/src/platform/routes.ts.
 */
import { createCronTickHandler } from '@nett/server/platform/routes.ts';
import { serverEnv } from '@/env';
import { getSql } from '@/lib/server/db';

export const maxDuration = 300;

export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  return createCronTickHandler({ sql: getSql(), cronSecret: env.CRON_SECRET })(request);
}
