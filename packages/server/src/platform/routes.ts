/**
 * Web-standard handlers behind the Next.js route files in apps/web/src/app/api/** (which only wire
 * env and the pool). Runtime-agnostic and tested with real Requests.
 *
 * - POST /api/cron/tick        Bearer CRON_SECRET -> runTick
 * - POST /api/cron/storage-sweep  Bearer CRON_SECRET -> runStorageSweep (D-119)
 * - POST /api/push/dispatch    Bearer CRON_SECRET -> dispatchNotifications
 * - POST/DELETE /api/push/subscribe  signed-in user (cookie session) -> save/delete subscription
 *
 * Secret routes refuse everything when the secret is not configured, compare it in constant time,
 * and answer with counts only.
 */
import { dispatchCategoryJobs } from '../ai/category-worker.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import { deletePushSubscription, savePushSubscription } from '../access.ts';
import { audited } from '../db.ts';
import type { Actor, Sql } from '../db.ts';
import { NettError } from '../errors.ts';
import { runTick } from './cron.ts';
import type { TickDeps } from './cron.ts';
import { dispatchAtAiDeadlines, dispatchNotifications } from './dispatch.ts';
import type { ApnsCanaryReceipt, ApnsOutboxSender, PushSender } from './dispatch.ts';
import type { StorageSweepResult } from './storage-sweep.ts';
import {
  BodyTooLargeError,
  isCrossSiteRequest,
  isJsonContentType,
  json,
  parseJsonBytes,
  readBodyLimited,
} from './http.ts';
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

/**
 * Whether the web's NETT_STORAGE_SWEEP lets the clean-up remove files: exactly `delete`, nothing
 * looser (no other case, no spaces, no `true` or `1`). Anything else keeps every run a dry run. Set
 * for Production only, never for a preview (D-119).
 */
export function isStorageSweepDeleting(value: string | undefined): boolean {
  return value === 'delete';
}

/** The clean-up's body: nothing, `{}`, or `{"dryRun": true|false}`. */
const MAX_SWEEP_BODY = 1024;

/** Whether the body asks for a dry run: true, false, or null for a body this route does not take. */
function askedForDryRun(bytes: Uint8Array): boolean | null {
  if (bytes.byteLength === 0) return false;
  const body = parseJsonBytes(bytes);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.some((key) => key !== 'dryRun')) return null;
  const dryRun: unknown = Reflect.get(body, 'dryRun');
  if (dryRun === undefined) return false;
  return typeof dryRun === 'boolean' ? dryRun : null;
}

/**
 * The daily clean-up of stored files nothing owns (storage-sweep.ts, D-119). Every run is a dry run
 * until removing is switched on (`deleting`, the web's NETT_STORAGE_SWEEP=delete); a body can then
 * still ask for a dry run (an operator's check), never the other way round. Answers counts only:
 * pg_net keeps the answer in the database for a while.
 */
export function createStorageSweepHandler(deps: {
  cronSecret: string | undefined;
  deleting: boolean;
  sweep: (opts: { now: Date; dryRun: boolean }) => Promise<StorageSweepResult>;
  /** A run that could not start (the adapter's server log). */
  onError: (error: unknown) => void;
  now?: () => Date;
}): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
    const denied = await checkCronSecret(req, deps.cronSecret);
    if (denied !== null) return denied;
    const bytes = await readBodyLimited(req, MAX_SWEEP_BODY).catch((error: unknown) => error);
    if (bytes instanceof BodyTooLargeError) return json({ error: 'payload_too_large' }, 413);
    const asked = bytes instanceof Uint8Array ? askedForDryRun(bytes) : null;
    if (asked === null) {
      return json({ error: 'invalid_request', message: 'expected no body, {} or {"dryRun": true}' }, 400);
    }
    const result = await deps
      .sweep({ now: deps.now?.() ?? new Date(), dryRun: !deps.deleting || asked })
      .catch((error: unknown) => {
        deps.onError(error);
        return null;
      });
    if (result === null) return json({ error: 'unavailable' }, 503);
    if (result.status === 'already_running') return json({ error: 'already_running' }, 409);
    const { dryRun, goneOwners, startOver, capped, recorded } = result;
    return json({ dryRun, goneOwners, startOver, capped, recorded }, 200);
  };
}

export function createDispatchHandler(deps: {
  sql: Sql;
  cronSecret: string | undefined;
  sender: PushSender | null;
  aiPorts?: AiPorts | null;
  apnsCanary?: () => Promise<ApnsCanaryReceipt>;
  apnsOutbox?: ApnsOutboxSender | null;
  /** Keeps authenticated dispatcher work alive after sending the immediate response. */
  afterResponse?: (work: () => Promise<void>) => void;
  now?: () => Date;
  /** Only these owners (tests). Default: everyone with unsent notifications. */
  ownerIds?: readonly string[];
}): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
    const denied = await checkCronSecret(req, deps.cronSecret);
    if (denied !== null) return denied;
    if (new URL(req.url).searchParams.get('apns-canary') === '1') {
      const receipt = (await deps
        .apnsCanary?.()
        .catch((): ApnsCanaryReceipt => ({ status: 'unavailable', auditRecorded: null }))) ?? {
        status: 'disabled',
        auditRecorded: null,
      };
      return json(receipt, receipt.status === 'accepted' ? 200 : 503);
    }
    const { sender, afterResponse, apnsOutbox } = deps;
    const ports = deps.aiPorts ?? null;
    const pushConfigured = sender !== null || (apnsOutbox !== undefined && apnsOutbox !== null);
    const send = async (ownerIds = deps.ownerIds) =>
      dispatchNotifications(deps.sql, sender, {
        now: deps.now?.(),
        ownerIds,
        apns: apnsOutbox,
      });
    const sendSettled = pushConfigured ? async (ownerId: string) => send([ownerId]) : undefined;
    const decide = async () => {
      await dispatchCategoryJobs(deps.sql, ports, deps.now, sendSettled).catch(() => null);
    };
    if (ports !== null && afterResponse !== undefined) {
      const followUp = async () => {
        if (!pushConfigured) return;
        await dispatchAtAiDeadlines(deps.sql, async () => send()).catch(() => null);
      };
      const running = Promise.all([decide(), followUp()]);
      afterResponse(async () => {
        await running;
      });
    } else {
      // Job processing also works when nobody has configured push.
      await decide();
    }
    if (!pushConfigured) return json({ error: 'push_not_configured' }, 503);
    const summary = await send();
    return json(summary, 200);
  };
}

export interface SessionInfo {
  userId: string;
  sessionId: string | null;
}

const MAX_SUBSCRIPTION_BODY = 4096;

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
    if (isCrossSiteRequest(req, deps.appOrigin ?? null)) return json({ error: 'forbidden' }, 403);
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
      if (error instanceof NettError && error.code === 'permission_denied') {
        return json({ error: 'forbidden', message: error.message }, 403);
      }
      if (error instanceof NettError && error.code === 'conflict') {
        return json({ error: 'conflict', message: error.message }, 409);
      }
      throw error;
    }
  };
}
