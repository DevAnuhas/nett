import 'server-only';
import { APNS_TOPIC, apnsConfigFrom, apnsPayload, sendApns, signProviderToken } from '@nett/app-api/apns.ts';
import type { Fetch } from '@nett/app-api/apns.ts';
import { dispatchApnsCanary } from '@nett/server/platform/apns-canary.ts';
import type { ApnsCanaryReceipt } from '@nett/server/platform/dispatch.ts';
import type { Sql } from '@nett/server/db.ts';
import { z } from 'zod';
import type { ServerEnv } from '@/env';
import { apnsHttp2Fetch } from './apns-http2';

const bindingSchema = z.object({ ownerId: z.uuid(), bindingId: z.uuid(), sessionId: z.uuid() });

/** A hosted deployment can send with the sandbox key only to the binding the owner opted in. */
export async function sendConfiguredApnsCanary(
  sql: Sql,
  env: ServerEnv,
  fetch: Fetch = apnsHttp2Fetch(),
): Promise<ApnsCanaryReceipt> {
  if (env.NETT_APNS !== 'canary' || env.VERCEL_ENV !== 'production') {
    return { status: 'disabled', auditRecorded: null };
  }
  const binding = bindingSchema.parse({
    ownerId: env.APNS_CANARY_OWNER_ID,
    bindingId: env.APNS_CANARY_BINDING_ID,
    sessionId: env.APNS_CANARY_SESSION_ID,
  });
  const config = apnsConfigFrom({ ...env, NETT_APNS: 'on' });
  if (config === null || config.topic !== APNS_TOPIC) throw new Error('Invalid sandbox APNs topic');
  const providerToken = await signProviderToken(config, new Date());
  const payload = apnsPayload({
    kind: 'test',
    title: 'Nett notification test',
    body: 'This is the notification test you requested.',
    url: null,
  });
  return dispatchApnsCanary(sql, binding, async (token) => {
    const result = await sendApns(
      fetch,
      { config, providerToken },
      { token, environment: 'development' },
      payload,
    );
    if (result.status === 'sent') return 'accepted';
    return result.status === 'retry' && result.reason === 'network' ? 'uncertain' : 'rejected';
  });
}
