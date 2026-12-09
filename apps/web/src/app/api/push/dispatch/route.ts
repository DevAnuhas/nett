/**
 * Push dispatcher (ARCHITECTURE.md §8.4): pg_net calls it when a notification is inserted, pg_cron
 * every 5 minutes. `Authorization: Bearer <CRON_SECRET>`. Logic: packages/server/src/platform.
 */
import { after } from 'next/server';
import { openAiPorts } from '@nett/server/ai/openai.ts';
import { createDispatchHandler } from '@nett/server/platform/routes.ts';
import { serverEnv } from '@/env';
import { getSql, keepAlive } from '@/lib/server/db';
import { sendConfiguredApnsCanary } from '../../_lib/apns-canary';
import { configuredApnsOutbox } from '../../_lib/apns-outbox';
import { webPushSender } from '../../_lib/push-sender';

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const env = serverEnv();
  const dispatch = createDispatchHandler({
    sql: getSql(),
    cronSecret: env.CRON_SECRET,
    sender: webPushSender(env),
    apnsCanary: async () => sendConfiguredApnsCanary(getSql(), env),
    apnsOutbox: configuredApnsOutbox(env),
    aiPorts: openAiPorts(env.OPENAI_API_KEY ?? null),
    afterResponse: after,
  });
  return keepAlive(dispatch(request));
}
