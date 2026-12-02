/**
 * Saves (POST) or removes (DELETE) the signed-in user's web push subscription. Body: the browser's
 * PushSubscription JSON ({ endpoint, keys: { p256dh, auth } }); DELETE needs only { endpoint }.
 */
import { createPushSubscriptionHandler } from '@nett/server/platform/routes.ts';
import { appOrigin } from '@/env';
import { getSql, keepAlive } from '@/lib/server/db';
import { getSessionUser } from '@/lib/server/session';

async function handle(request: Request): Promise<Response> {
  const subscribe = createPushSubscriptionHandler({
    sql: getSql(),
    currentUser: async () => {
      const user = await getSessionUser();
      return user === null ? null : { userId: user.userId, sessionId: user.sessionId };
    },
    appOrigin: appOrigin(),
  });
  return keepAlive(subscribe(request));
}

export async function POST(request: Request): Promise<Response> {
  return handle(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handle(request);
}
