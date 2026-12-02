/** Web push over VAPID with the Node `web-push` library (D-014). Server only. */
import 'server-only';
import { WebPushError, sendNotification } from 'web-push';
import type { PushSender } from '@nett/server/platform/dispatch.ts';
import type { ServerEnv } from '@/env';

/** Null when VAPID is not configured: the dispatcher then answers 503 and sends nothing. */
export function webPushSender(env: ServerEnv): PushSender | null {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  const subject = env.VAPID_SUBJECT;
  if (publicKey === undefined || privateKey === undefined || subject === undefined) return null;
  const vapidDetails = { subject, publicKey, privateKey };
  return {
    send: async (target, payload, opts) => {
      try {
        await sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          payload,
          {
            vapidDetails,
            TTL: opts.ttlSeconds,
            urgency: opts.urgency,
            ...(opts.topic === undefined ? {} : { topic: opts.topic }),
            timeout: 10_000,
          },
        );
        return { ok: true };
      } catch (error) {
        if (error instanceof WebPushError) {
          return {
            ok: false,
            statusCode: error.statusCode,
            message: (error.body || error.message).slice(0, 200),
          };
        }
        return {
          ok: false,
          statusCode: null,
          message: error instanceof Error ? error.message.slice(0, 200) : 'send failed',
        };
      }
    },
  };
}
