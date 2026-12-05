/**
 * The daily clean-up of stored files nothing owns (D-119), called by pg_cron through pg_net with
 * `Authorization: Bearer <CRON_SECRET>`. Logic: packages/server/src/platform/storage-sweep.ts and
 * routes.ts. Every run is a dry run until NETT_STORAGE_SWEEP is `delete` (Production only).
 */
import { createStorageSweepHandler, isStorageSweepDeleting } from '@nett/server/platform/routes.ts';
import { createStorageSweep } from '@nett/server/platform/storage-sweep.ts';
import { serverEnv } from '@/env';
import { getSql, keepAlive } from '@/lib/server/db';
import { logServerError, logServerInfo } from '@/lib/server/log';

export const maxDuration = 300;

function onError(error: unknown): void {
  logServerError('storage_sweep', error);
}

export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  const handle = createStorageSweepHandler({
    cronSecret: env.CRON_SECRET,
    deleting: isStorageSweepDeleting(env.NETT_STORAGE_SWEEP),
    onError,
    sweep: createStorageSweep({
      sql: getSql(),
      storage: { url: env.NEXT_PUBLIC_SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY },
      log: (line) => {
        logServerInfo('storage_sweep', line);
      },
      onError,
    }),
  });
  return keepAlive(handle(request));
}
