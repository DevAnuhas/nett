/**
 * Hourly scheduler tick (ARCHITECTURE.md §8.5), called by pg_cron through pg_net with
 * `Authorization: Bearer <CRON_SECRET>`. Logic: packages/server/src/platform/routes.ts. The demo
 * workspace is reset at 03:00 from the bundled demo-3-months scenario.
 */
import { resetDemoWorkspace } from '@nett/server/platform/demo.ts';
import { demoScenario } from '@nett/server/platform/demo-scenario.ts';
import { removeOwnerObjects } from '@nett/server/platform/demo-storage.ts';
import { createCronTickHandler } from '@nett/server/platform/routes.ts';
import { serverEnv } from '@/env';
import { getSql } from '@/lib/server/db';

export const maxDuration = 300;

export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  const sql = getSql();
  const storage = { url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY };
  return createCronTickHandler({
    sql,
    cronSecret: env.CRON_SECRET,
    resetDemo: async (userId) => {
      await removeOwnerObjects(storage, userId);
      await resetDemoWorkspace(sql, userId, demoScenario());
    },
  })(request);
}
