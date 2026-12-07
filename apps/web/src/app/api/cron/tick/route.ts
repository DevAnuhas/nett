/**
 * Hourly scheduler tick (ARCHITECTURE.md §8.5), called by pg_cron through pg_net with
 * `Authorization: Bearer <CRON_SECRET>`. Logic: packages/server/src/platform/routes.ts. At 03:00
 * the demo workspace is regenerated to end yesterday, so it always looks current.
 */
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { createCronTickHandler } from '@nett/server/platform/routes.ts';
import { serverEnv } from '@/env';
import { getSql, keepAlive } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { runMerchantLogoCheck } from '@/lib/server/merchant-logo-job';
import { resetDemo } from '../../_lib/demo';

export const maxDuration = 300;

export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  const sql = getSql();
  const storage = { url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY };
  const demo = { sql, storage, admin: createAuthAdmin(storage), email: env.DEMO_USER_EMAIL ?? null };
  const tick = createCronTickHandler({
    sql,
    cronSecret: env.CRON_SECRET,
    resetDemo: async (owner, now) => resetDemo(demo, owner, now),
  });
  const response = await keepAlive(tick(request));
  if (response.ok) {
    try {
      await keepAlive(runMerchantLogoCheck(sql, new Date()));
    } catch (error) {
      logServerError('cron.merchant_logo', error);
    }
  }
  return response;
}
