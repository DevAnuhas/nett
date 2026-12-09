/**
 * The RevenueCat webhook over Web-standard Request/Response (docs/billing.md §5, D-154), behind the
 * `billing` Edge Function, which only wires env and the pool. Runtime-agnostic and tested in Node
 * with real Requests.
 *
 *   POST /billing/revenuecat    Authorization: <REVENUECAT_WEBHOOK_AUTH, verbatim>
 *
 * 1. Authenticate: the Authorization header must equal the configured value, compared in constant
 *    time, before the body is read; anything else (no secret configured included) is a bare 401.
 * 2. Bound the input: at most 64 KiB; read loosely: the event id, type, environment and app user
 *    ids only.
 * 3-7. billing.applyWebhook.
 * Answers are a status word, never entitlement data: 200 applied, ignored, duplicate or test; 503
 * busy or unavailable (RevenueCat retries); 400 invalid; 413 too_large; 404 and 405 for anything
 * but the one route.
 */
import { isAppUserId } from '@nett/core/billing.ts';
import { applyWebhook } from '../billing.ts';
import type { WebhookEvent, WebhookOutcome } from '../contracts-billing.ts';
import type { Sql } from '../db.ts';
import { BodyTooLargeError, NO_STORE, json, parseJsonBytes, readBodyLimited } from '../platform/http.ts';
import { timingSafeEqualText } from '../platform/tokens.ts';
import type { RevenueCatPort } from './revenuecat.ts';

/** RevenueCat's events are a few KiB; anything near this is not one. */
export const WEBHOOK_MAX_BYTES = 64 * 1024;

const ROUTE = '/billing/revenuecat';
const EVENT_ID = /^[A-Za-z0-9_.:-]{1,128}$/u;
const EVENT_TYPE = /^[A-Z][A-Z0-9_]{0,63}$/u;
/** How many ids of one list are looked at: an event names a handful. */
const IDS_PER_LIST = 50;
const MAX_PEOPLE = 20;

const STATUS: Readonly<Record<WebhookOutcome, number>> = {
  applied: 200,
  ignored: 200,
  duplicate: 200,
  test: 200,
  busy: 503,
  unavailable: 503,
};

export interface BillingHandlerDeps {
  sql: Sql;
  port: RevenueCatPort;
  /** The webhook's Authorization value. Null or empty: every request is refused. */
  webhookAuth: string | null;
  /** Request clock (tests inject it). */
  now?: () => Date;
  /** What failed (the function's log). Never the request or its body. */
  onError?: (error: unknown) => void;
}

function field(value: object, key: string): unknown {
  return Reflect.get(value, key);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The strings of a field that is a string or a list of them (the first IDS_PER_LIST). */
function idsIn(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.slice(0, IDS_PER_LIST);
  return [value];
}

function environmentOf(value: unknown): WebhookEvent['environment'] {
  if (value === 'PRODUCTION') return 'production';
  if (value === 'SANDBOX') return 'sandbox';
  return 'unknown';
}

/**
 * The parts of a webhook body Nett reads (billing.md §5 step 2), or null when there is no event with
 * an id. Every other field (price, country, transaction ids, subscriber attributes) is ignored; a
 * type Nett can't keep is `UNKNOWN`, an environment it doesn't know is `unknown`, and only
 * lowercase UUIDs are kept as people, each once, at most 20.
 */
export function parseWebhookEvent(body: unknown): WebhookEvent | null {
  if (!isObject(body)) return null;
  const event = field(body, 'event');
  if (!isObject(event)) return null;
  const id = field(event, 'id');
  if (typeof id !== 'string' || !EVENT_ID.test(id)) return null;
  const type = field(event, 'type');
  const named = [
    ...idsIn(field(event, 'app_user_id')),
    ...idsIn(field(event, 'original_app_user_id')),
    ...idsIn(field(event, 'aliases')),
    ...idsIn(field(event, 'transferred_from')),
    ...idsIn(field(event, 'transferred_to')),
  ].filter((value): value is string => isAppUserId(value));
  return {
    eventId: id,
    type: typeof type === 'string' && EVENT_TYPE.test(type) ? type : 'UNKNOWN',
    environment: environmentOf(field(event, 'environment')),
    appUserIds: [...new Set(named)].slice(0, MAX_PEOPLE),
  };
}

function status(word: string, code: number, headers: Record<string, string> = {}): Response {
  return json({ status: word }, code, headers);
}

/** A refusal with no detail at all (billing.md §5 step 1). */
function unauthorized(): Response {
  return new Response(null, { status: 401, headers: NO_STORE });
}

async function authorized(req: Request, secret: string | null): Promise<boolean> {
  if (secret === null || secret === '') return false;
  return timingSafeEqualText(req.headers.get('authorization') ?? '', secret);
}

/** The body as an event, or the response that refuses it. */
async function readEvent(req: Request): Promise<WebhookEvent | Response> {
  try {
    const event = parseWebhookEvent(parseJsonBytes(await readBodyLimited(req, WEBHOOK_MAX_BYTES)));
    return event ?? status('invalid', 400);
  } catch (error) {
    if (error instanceof BodyTooLargeError) return status('too_large', 413);
    throw error;
  }
}

export function createBillingHandler(deps: BillingHandlerDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    if (new URL(req.url).pathname !== ROUTE) return status('not_found', 404);
    if (req.method !== 'POST') return status('method_not_allowed', 405, { allow: 'POST' });
    if (!(await authorized(req, deps.webhookAuth))) return unauthorized();
    try {
      const event = await readEvent(req);
      if (event instanceof Response) return event;
      const outcome = await applyWebhook(deps.sql, deps.port, event, {
        now: deps.now?.() ?? new Date(),
        signal: req.signal,
        onReadError: deps.onError,
      });
      return status(outcome, STATUS[outcome]);
    } catch (error) {
      deps.onError?.(error);
      return status('unavailable', 503);
    }
  };
}
