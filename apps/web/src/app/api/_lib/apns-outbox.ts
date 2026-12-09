import 'server-only';
import { APNS_TOPIC, apnsConfigFrom, apnsPayload, providerTokens, sendApns } from '@nett/app-api/apns.ts';
import type { Fetch } from '@nett/app-api/apns.ts';
import type { ApnsOutboxSender } from '@nett/server/platform/apns-outbox.ts';
import { z } from 'zod';
import type { ServerEnv } from '@/env';
import { apnsHttp2Fetch } from './apns-http2';

const bindingSchema = z.object({ ownerId: z.uuid(), bindingId: z.uuid(), sessionId: z.uuid() });
const senders = new WeakMap<ServerEnv, ApnsOutboxSender | null>();

function sandboxConfig(env: ServerEnv) {
  try {
    const config = apnsConfigFrom({ ...env, NETT_APNS: 'on' });
    return config?.topic === APNS_TOPIC ? config : null;
  } catch {
    return null;
  }
}

export function sandboxOutboxSender(env: ServerEnv, fetch: Fetch): ApnsOutboxSender | null {
  if (env.NETT_APNS !== 'owner-sandbox' || env.VERCEL_ENV !== 'production') return null;
  const binding = bindingSchema.safeParse({
    ownerId: env.APNS_OUTBOX_OWNER_ID,
    bindingId: env.APNS_OUTBOX_BINDING_ID,
    sessionId: env.APNS_OUTBOX_SESSION_ID,
  });
  const start = z.iso.datetime({ precision: 3 }).safeParse(env.APNS_OUTBOX_ACTIVE_FROM);
  if (!binding.success || !start.success) return null;
  const activeFrom = new Date(start.data);
  if (Number.isNaN(activeFrom.getTime())) return null;
  const config = sandboxConfig(env);
  if (config === null) return null;
  const tokens = providerTokens(config);
  return {
    binding: binding.data,
    activeFrom,
    send: async (token, alert, options) => {
      // A signing failure occurs before any send. Let the existing sweep try again after cooldown.
      const providerToken = await tokens.current(new Date()).catch(() => null);
      if (providerToken === null) return { status: 'retry' };
      const result = await sendApns(
        async (url, init) => {
          const headers = new Headers(init.headers);
          headers.set('apns-id', alert.id);
          headers.set('apns-collapse-id', options.topic ?? alert.id);
          headers.set('apns-priority', options.urgency === 'high' ? '10' : '5');
          return fetch(url, { ...init, headers });
        },
        { config, providerToken },
        { token, environment: 'development' },
        apnsPayload(alert),
      );
      if (result.status === 'sent') return { status: 'accepted' };
      if (result.status === 'drop_token') return { status: 'retired', invalidatedAt: result.invalidatedAt };
      if (result.status === 'failed') return { status: 'rejected' };
      if (result.reason === 'network') return { status: 'uncertain' };
      if (result.reason === 'ExpiredProviderToken') tokens.reset();
      return { status: 'retry' };
    },
  };
}

export function configuredApnsOutbox(env: ServerEnv): ApnsOutboxSender | null {
  const cached = senders.get(env);
  if (cached !== undefined) return cached;
  const sender = sandboxOutboxSender(env, apnsHttp2Fetch());
  senders.set(env, sender);
  return sender;
}
