/**
 * SMS ingest endpoint (ARCHITECTURE.md §8.2), runtime-agnostic: the Supabase Edge Function is a
 * thin adapter around `createIngestHandler`, and tests drive it with real Request objects in Node.
 *
 * Order of checks, cheapest and least revealing first:
 *   1. method, bearer shape (no DB)              -> 405 / 401
 *   2. content type, body <= 4 KB, field limits  -> 415 / 413 / 400
 *   3. device token lookup (sha256)              -> 401 (unknown and revoked look identical)
 *   4. rate limit: an atomic per-device, per-minute counter, bumped before the call
 *                                                -> 429 (audited once per window)
 *   5. the Shortcut's test alert (docs/shortcut.md) -> 202 test: audited as ingest.test, nothing
 *      stored; the token lookup already marked the device as heard from.
 *   6. inside audited('ingest.sms'), so every call is audited against a real device, never with the text:
 *      a. OTP -> 202 dropped. The text never reaches the use-case or the database.
 *      b. received_at within [now - 7 days, now + 10 min]  -> 400
 *      c. ingest.ingestSms; the response says only accepted/duplicate/dropped.
 */
import { MAX_CLOCK_SKEW_MS, isOtp } from '@nett/core/parsers/index.ts';
import { isShortcutTestAlert } from '@nett/core/parsers/shortcut.ts';
import type { IngestSmsInput, IngestSmsResult } from '../contracts.ts';
import { audit, audited, one, withUser } from '../db.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { NettError } from '../errors.ts';
import type { NettErrorCode } from '../errors.ts';
import { normalizeSender, parserBySender } from '../engine/parsers.ts';
import {
  ingestSms as defaultIngestSms,
  isDeliveryId,
  isNumberShapedSender,
  MAX_DELIVERY_ID_CHARS,
} from '../ingest.ts';
import { resolveDeviceToken } from '../system.ts';
import { BodyTooLargeError, isJsonContentType, json, parseJsonBytes, readBodyLimited } from './http.ts';
import { bearerToken, isTokenShape } from './tokens.ts';

export const INGEST_LIMITS = {
  maxBodyBytes: 4096,
  maxTextChars: 1000,
  maxSenderChars: 32,
  maxDeliveryIdChars: MAX_DELIVERY_ID_CHARS,
  perDevicePerMinute: 30,
  maxAgeMs: 7 * 86_400_000,
  maxFutureSkewMs: MAX_CLOCK_SKEW_MS,
} as const;

export interface IngestDeps {
  sql: Sql;
  /** The use-case; injectable for tests. Defaults to ingest.ingestSms. */
  ingestSms?: (ctx: Ctx, input: IngestSmsInput) => Promise<IngestSmsResult>;
  /** Request clock; defaults to the wall clock. */
  now?: () => Date;
}

const UNAUTHORIZED = (): Response => json({ error: 'unauthorized' }, 401, { 'www-authenticate': 'Bearer' });
const BAD_REQUEST = (message: string): Response => json({ error: 'invalid_request', message }, 400);

/** ISO 8601 date-time with an explicit offset, e.g. 2026-11-17T14:36:02+05:30. */
export const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

export interface IngestBody {
  text: string;
  sender: string;
  receivedAt: string;
  /** The phone's id for this one message (D-133), lower case; null when it sent none. */
  deliveryId: string | null;
}

/** Validates the JSON body shape and field limits. Returns an error message or the body. */
export function parseIngestBody(value: unknown): IngestBody | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'body must be a JSON object';
  }
  const text: unknown = Reflect.get(value, 'text');
  const sender: unknown = Reflect.get(value, 'sender');
  const receivedAt: unknown = Reflect.get(value, 'received_at');
  const deliveryId: unknown = Reflect.get(value, 'delivery_id');
  if (typeof text !== 'string' || text.trim() === '') return 'text is required';
  if (text.length > INGEST_LIMITS.maxTextChars) {
    return `text must be at most ${INGEST_LIMITS.maxTextChars} characters`;
  }
  if (sender !== undefined && sender !== null && typeof sender !== 'string') return 'sender must be text';
  if (typeof receivedAt !== 'string' || !INSTANT.test(receivedAt) || Number.isNaN(Date.parse(receivedAt))) {
    return 'received_at must be an ISO 8601 date-time with offset';
  }
  // Absent or null: none (the Shortcut and older app builds). Anything else must be one UUID.
  if (deliveryId !== undefined && deliveryId !== null && !isDeliveryId(deliveryId)) {
    return 'delivery_id must be a UUID';
  }
  return {
    text,
    sender: usableSender(sender),
    receivedAt,
    deliveryId: typeof deliveryId === 'string' ? deliveryId.toLowerCase() : null,
  };
}

/**
 * The sender as ingest uses it. A Message automation may pass none, or a contact's name or number
 * instead of the bank's sender id. A name longer than a sender id can be counts as unknown (''),
 * and an unknown sender's or a name's text is stored only when it parses as an alert of a bank the
 * user has; a number is kept a number, cut to length, so it is never routed by content (D-048).
 */
export function usableSender(value: unknown): string {
  if (typeof value !== 'string') return '';
  const sender = value.trim();
  if (sender.length <= INGEST_LIMITS.maxSenderChars) return sender;
  // A number stays a number however long, so it is never routed by content (D-048).
  return isNumberShapedSender(sender) ? sender.slice(0, INGEST_LIMITS.maxSenderChars).trim() : '';
}

/** What the audit records as the sender: a bank sender id, never a contact's name or number. */
export function auditSender(sender: string): string {
  const normalized = normalizeSender(sender);
  if (normalized === '') return 'none';
  return parserBySender(normalized) === null ? 'other' : normalized;
}

/** received_at sanity: not older than 7 days, not more than 10 minutes in the future. */
export function receivedAtProblem(receivedAt: string, now: Date): string | null {
  const at = Date.parse(receivedAt);
  if (at < now.getTime() - INGEST_LIMITS.maxAgeMs) return 'received_at is more than 7 days old';
  if (at > now.getTime() + INGEST_LIMITS.maxFutureSkewMs) return 'received_at is in the future';
  return null;
}

const MINUTE_MS = 60_000;
/** Counter rows older than this are deleted as the device's next call comes in. */
const RATE_ROWS_KEPT_MS = 10 * MINUTE_MS;

/** The minute bucket a call falls in. */
export function rateMinute(now: Date): Date {
  return new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
}

/**
 * Counts this call against the device's current minute and returns its position in that minute
 * (1 for the first call). One `insert … on conflict do update … returning` statement: concurrent
 * calls serialise on the row, so each gets a distinct number and a burst cannot pass the limit.
 */
async function countCall(sql: Sql, actor: Actor, deviceId: string, now: Date): Promise<number> {
  const minute = rateMinute(now);
  return withUser(sql, actor, async ({ tx }) => {
    await tx`
      delete from nett.ingest_rate
      where device_id = ${deviceId} and minute < ${new Date(minute.getTime() - RATE_ROWS_KEPT_MS)}`;
    const row = one(
      await tx<{ calls: number }[]>`
        insert into nett.ingest_rate (device_id, minute) values (${deviceId}, ${minute})
        on conflict (device_id, minute) do update set calls = nett.ingest_rate.calls + 1
        returning calls`,
    );
    return row.calls;
  });
}

/**
 * What the audit row records about the result: never ids or ledger data, never the text. A delivery
 * id reused for another message is flagged (never the id itself). The flag is for whoever reads the
 * audit log: Activity does not show audit details.
 */
export function resultAudit(result: IngestSmsResult): Record<string, unknown> {
  const outcome = result.detail?.outcome;
  return {
    result: result.status,
    ...(outcome === undefined ? {} : { outcome }),
    ...(result.detail?.deliveryIdReused === true ? { deliveryIdReused: true } : {}),
  };
}

const OTP_DROPPED: IngestSmsResult = { status: 'dropped', detail: { outcome: 'otp' } };

const ERROR_RESPONSES: Record<NettErrorCode, (error: NettError) => Response> = {
  invalid_input: (error) => BAD_REQUEST(error.message),
  rate_limited: () => json({ error: 'rate_limited' }, 429, { 'retry-after': '60' }),
  permission_denied: () => json({ error: 'forbidden' }, 403),
  not_implemented: () => json({ error: 'unavailable' }, 503, { 'retry-after': '300' }),
  not_found: () => json({ error: 'internal' }, 500),
  conflict: () => json({ error: 'internal' }, 500),
  unsupported: () => json({ error: 'internal' }, 500),
  // Never reaches ingest: the category pipeline falls back to a question when AI is unavailable.
  ai_unavailable: () => json({ error: 'internal' }, 500),
};

/** Use-case failures as statuses. Never echoes internal messages except validation messages. */
function statusFor(error: unknown): Response {
  if (error instanceof NettError) return ERROR_RESPONSES[error.code](error);
  return json({ error: 'internal' }, 500);
}

/** The only shapes a device ever sees. Never ledger data, never ids. */
function resultResponse(result: IngestSmsResult): Response {
  if (result.status === 'duplicate') return json({ status: 'duplicate' }, 200);
  if (result.status === 'dropped') return json({ status: 'dropped' }, 202);
  return json({ status: 'accepted' }, 202);
}

async function readBody(req: Request): Promise<IngestBody | Response> {
  if (!isJsonContentType(req.headers.get('content-type'))) {
    return json({ error: 'unsupported_media_type' }, 415);
  }
  const bytes = await readBodyLimited(req, INGEST_LIMITS.maxBodyBytes).catch((error: unknown) => error);
  if (bytes instanceof BodyTooLargeError) return json({ error: 'payload_too_large' }, 413);
  if (!(bytes instanceof Uint8Array)) return BAD_REQUEST('unreadable body');
  const body = parseIngestBody(parseJsonBytes(bytes));
  return typeof body === 'string' ? BAD_REQUEST(body) : body;
}

export function createIngestHandler(deps: IngestDeps): (req: Request) => Promise<Response> {
  const ingest = deps.ingestSms ?? defaultIngestSms;
  const clock = deps.now ?? (() => new Date());

  return async (req) => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
    const token = bearerToken(req.headers.get('authorization'));
    if (token === null || !isTokenShape('device', token)) return UNAUTHORIZED();

    const body = await readBody(req);
    if (body instanceof Response) return body;

    const device = await resolveDeviceToken(deps.sql, token);
    if (device === null) return UNAUTHORIZED();
    const now = clock();
    const actor: Actor = {
      type: 'device',
      userId: device.userId,
      id: device.deviceId,
      label: device.deviceName,
    };
    const detail = { sender: auditSender(body.sender), via: 'shortcut' };

    const calls = await countCall(deps.sql, actor, device.deviceId, now);
    if (calls > INGEST_LIMITS.perDevicePerMinute) {
      // One audit row per window: repeated 429s must not become an unbounded write path.
      if (calls === INGEST_LIMITS.perDevicePerMinute + 1) {
        await audit(deps.sql, actor, {
          action: 'ingest.sms',
          outcome: 'denied',
          detail: { ...detail, error: 'rate_limited' },
        });
      }
      return json({ error: 'rate_limited' }, 429, { 'retry-after': '60' });
    }

    const otp = isOtp(body.text);
    if (!otp && isShortcutTestAlert(body.text)) {
      await audit(deps.sql, actor, { action: 'ingest.test', outcome: 'ok', detail: { via: 'shortcut' } });
      return json({ status: 'test' }, 202);
    }

    try {
      const result = await audited(
        deps.sql,
        actor,
        {
          action: 'ingest.sms',
          now,
          detail,
          // A deadlock or serialization abort rolled the whole ingest back; it is idempotent (the
          // fingerprint, the same-text dedupe), and the Shortcut never retries: run it once more.
          retryTransientOnce: true,
          target: (r: IngestSmsResult) =>
            r.detail?.originalId === undefined ? undefined : { type: 'original', id: r.detail.originalId },
          resultDetail: resultAudit,
        },
        async (ctx) => {
          // An OTP is dropped here, audited as such: the text never reaches the use-case or the DB.
          if (otp) return OTP_DROPPED;
          const problem = receivedAtProblem(body.receivedAt, now);
          if (problem !== null) throw new NettError('invalid_input', problem);
          return ingest(ctx, {
            text: body.text,
            sender: body.sender,
            receivedAt: body.receivedAt,
            via: 'shortcut',
            deviceId: device.deviceId,
            ...(body.deliveryId === null ? {} : { deliveryId: body.deliveryId }),
          });
        },
      );
      return resultResponse(result);
    } catch (error) {
      return statusFor(error);
    }
  };
}
