/**
 * Saves (POST) or removes (DELETE) the signed-in user's web push subscription. Body: the browser's
 * PushSubscription JSON ({ endpoint, keys: { p256dh, auth } }); DELETE needs only { endpoint }.
 */
import { createPushSubscriptionHandler } from '@nett/server/platform/routes.ts';
import { serverEnv } from '@/env';
import { getSql } from '@/lib/server/db';
import { getSessionUser } from '@/lib/server/session';

async function handle(request: Request): Promise<Response> {
  const env = serverEnv();
  return createPushSubscriptionHandler({
    sql: getSql(),
    currentUser: async () => {
      const user = await getSessionUser();
      return user === null ? null : { userId: user.userId, sessionId: user.sessionId };
    },
    appOrigin: env.NETT_APP_URL === undefined ? null : new URL(env.NETT_APP_URL).origin,
  })(request);
}

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handle(request);
}
