/**
 * Web-standard handlers behind the Next.js route files in apps/web/src/app/api/** (which only wire
 * env and the pool). Runtime-agnostic and tested with real Requests.
 *
 * - POST /api/cron/tick        Bearer CRON_SECRET -> runTick
 * - POST /api/push/dispatch    Bearer CRON_SECRET -> dispatchNotifications
 * - POST/DELETE /api/push/subscribe  signed-in user (cookie session) -> save/delete subscription
 *
 * Secret routes refuse everything when the secret is not configured, compare it in constant time,
 * and answer with counts only.
 */
import { deletePushSubscription, savePushSubscription } from '../access.ts';
import { audited } from '../db.ts';
import type { Actor, Sql } from '../db.ts';
import { NettError } from '../errors.ts';
import { runTick } from './cron.ts';
import type { TickDeps } from './cron.ts';
import { dispatchNotifications } from './dispatch.ts';
import type { PushSender } from './dispatch.ts';
import { BodyTooLargeError, isJsonContentType, json, parseJsonBytes, readBodyLimited } from './http.ts';
import { bearerToken, timingSafeEqualText } from './tokens.ts';

const UNAUTHORIZED = (): Response => json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer' });

/** null = authorized; otherwise the response to return. */
export async function checkCronSecret(req: Request, secret: string | undefined): Promise<Response | null> {
  if (secret === undefined || secret.length < 24) return json({ error: 'not_configured' }, 503);
  const presented = bearerToken(req.headers.get('authorization')) ?? '';
  return (await timingSafeEqualText(presented, secret)) ? null : UNAUTHORIZED();
}

export function createCronTickHandler(
  deps: TickDeps & { cronSecret: string | undefined; now?: () => Date },
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
    const denied = await checkCronSecret(req, deps.cronSecret);
    if (denied !== null) return denied;
    const summary = await runTick(deps, deps.now?.() ?? new Date());
    return json(summary, 200);
  };
}

export function createDispatchHandler(deps: {
  sql: Sql;
  cronSecret: string | undefined;
  sender: PushSender | null;
  now?: () => Date;
  /** Only these owners (tests). Default: everyone with unsent notifications. */
  ownerIds?: readonly string[];
}): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
    const denied = await checkCronSecret(req, deps.cronSecret);
    if (denied !== null) return denied;
    if (deps.sender === null) return json({ error: 'push_not_configured' }, 503);
    const summary = await dispatchNotifications(deps.sql, deps.sender, {
      now: deps.now?.(),
      ownerIds: deps.ownerIds,
    });
    return json(summary, 200);
  };
}

export interface SessionInfo {
  userId: string;
  sessionId: string | null;
}

const MAX_SUBSCRIPTION_BODY = 4096;

/**
 * Cookie-authenticated JSON endpoint: refuse cross-site requests. A JSON content type already forces
 * a CORS preflight that this endpoint never answers; Origin / Sec-Fetch-Site make it explicit.
 */
function crossSite(req: Request, appOrigin: string | null): boolean {
  if (req.headers.get('sec-fetch-site') === 'cross-site') return true;
  const origin = req.headers.get('origin');
  if (origin === null) return false;
  const expected = appOrigin ?? new URL(req.url).origin;
  return origin !== expected;
}

interface SubscriptionBody {
  endpoint: string;
  p256dh: string;
  auth: string;
}

function parseSubscription(value: unknown, needKeys: boolean): SubscriptionBody | null {
  if (typeof value !== 'object' || value === null) return null;
  const endpoint: unknown = Reflect.get(value, 'endpoint');
  const keys: unknown = Reflect.get(value, 'keys');
  const p256dh: unknown = typeof keys === 'object' && keys !== null ? Reflect.get(keys, 'p256dh') : undefined;
  const auth: unknown = typeof keys === 'object' && keys !== null ? Reflect.get(keys, 'auth') : undefined;
  if (typeof endpoint !== 'string') return null;
  if (!needKeys) return { endpoint, p256dh: '', auth: '' };
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  return { endpoint, p256dh, auth };
}

export function createPushSubscriptionHandler(deps: {
  sql: Sql;
  currentUser: () => Promise<SessionInfo | null>;
  /** Public origin of the web app (NETT_APP_URL); default: the request's own origin. */
  appOrigin?: string | null;
}): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== 'POST' && req.method !== 'DELETE') {
      return json({ error: 'method_not_allowed' }, 405, { allow: 'POST, DELETE' });
    }
    if (crossSite(req, deps.appOrigin ?? null)) return json({ error: 'forbidden' }, 403);
    if (!isJsonContentType(req.headers.get('content-type'))) {
      return json({ error: 'unsupported_media_type' }, 415);
    }
    const user = await deps.currentUser();
    if (user === null) return json({ error: 'unauthorized' }, 401);
    const bytes = await readBodyLimited(req, MAX_SUBSCRIPTION_BODY).catch((error: unknown) => error);
    if (bytes instanceof BodyTooLargeError) return json({ error: 'payload_too_large' }, 413);
    if (!(bytes instanceof Uint8Array)) return json({ error: 'invalid_request' }, 400);
    const subscribe = req.method === 'POST';
    const body = parseSubscription(parseJsonBytes(bytes), subscribe);
    if (body === null) {
      return json({ error: 'invalid_request', message: 'expected a PushSubscription JSON' }, 400);
    }
    const actor: Actor = { type: 'web', userId: user.userId, id: user.sessionId ?? undefined };
    const userAgent = req.headers.get('user-agent')?.slice(0, 300);
    try {
      await audited(
        deps.sql,
        actor,
        { action: subscribe ? 'web.push_subscribe' : 'web.push_unsubscribe' },
        async (ctx) =>
          subscribe
            ? savePushSubscription(ctx, {
                endpoint: body.endpoint,
                p256dh: body.p256dh,
                auth: body.auth,
                userAgent,
              })
            : deletePushSubscription(ctx, body.endpoint),
      );
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    } catch (error) {
      if (error instanceof NettError && error.code === 'invalid_input') {
        return json({ error: 'invalid_request', message: error.message }, 400);
      }
      throw error;
    }
  };
}
