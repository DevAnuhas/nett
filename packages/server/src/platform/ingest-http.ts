/**
 * SMS ingest endpoint (ARCHITECTURE.md §8.2), runtime-agnostic: the Supabase Edge Function is a
 * thin adapter around `createIngestHandler`, and tests drive it with real Request objects in Node.
 *
 * Order of checks, cheapest and least revealing first:
 *   1. method, bearer shape (no DB)              -> 405 / 401
 *   2. content type, body <= 4 KB, field limits  -> 415 / 413 / 400
 *   3. OTP -> 202 dropped. Nothing is stored, logged or even looked up: the OTP never reaches the DB.
 *   4. device token lookup (sha256)              -> 401 (unknown and revoked look identical)
 *   5. rate limit: 30 audited calls/min/device   -> 429 (audited once per window)
 *   6. received_at within [now - 7 days, now + 10 min]  -> 400 (audited)
 *   7. ingest.ingestSms inside audited('ingest.sms'); the response says only accepted/duplicate/dropped.
 */
import { isOtp } from '@nett/core/parsers/index.ts';
import type { IngestSmsInput, IngestSmsResult } from '../contracts.ts';
import { audit, audited, one, withUser } from '../db.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { NettError } from '../errors.ts';
import type { NettErrorCode } from '../errors.ts';
import { ingestSms as defaultIngestSms } from '../ingest.ts';
import { resolveDeviceToken } from '../system.ts';
import { BodyTooLargeError, isJsonContentType, json, parseJsonBytes, readBodyLimited } from './http.ts';
import { bearerToken, isTokenShape } from './tokens.ts';

export const INGEST_LIMITS = {
  maxBodyBytes: 4096,
  maxTextChars: 1000,
  maxSenderChars: 32,
  perDevicePerMinute: 30,
  maxAgeMs: 7 * 86_400_000,
  maxFutureSkewMs: 10 * 60_000,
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
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

export interface IngestBody {
  text: string;
  sender: string;
  receivedAt: string;
}

/** Validates the JSON body shape and field limits. Returns an error message or the body. */
export function parseIngestBody(value: unknown): IngestBody | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'body must be a JSON object';
  }
  const text: unknown = Reflect.get(value, 'text');
  const sender: unknown = Reflect.get(value, 'sender');
  const receivedAt: unknown = Reflect.get(value, 'received_at');
  if (typeof text !== 'string' || text.trim() === '') return 'text is required';
  if (text.length > INGEST_LIMITS.maxTextChars) {
    return `text must be at most ${INGEST_LIMITS.maxTextChars} characters`;
  }
  if (typeof sender !== 'string' || sender.trim() === '') return 'sender is required';
  if (sender.trim().length > INGEST_LIMITS.maxSenderChars) {
    return `sender must be at most ${INGEST_LIMITS.maxSenderChars} characters`;
  }
  if (typeof receivedAt !== 'string' || !INSTANT.test(receivedAt) || Number.isNaN(Date.parse(receivedAt))) {
    return 'received_at must be an ISO 8601 date-time with offset';
  }
  return { text, sender: sender.trim(), receivedAt };
}

/** received_at sanity: not older than 7 days, not more than 10 minutes in the future. */
export function receivedAtProblem(receivedAt: string, now: Date): string | null {
  const at = Date.parse(receivedAt);
  if (at < now.getTime() - INGEST_LIMITS.maxAgeMs) return 'received_at is more than 7 days old';
  if (at > now.getTime() + INGEST_LIMITS.maxFutureSkewMs) return 'received_at is in the future';
  return null;
}

/**
 * Calls this device made in the last minute (audited calls), and whether it was already told 429.
 * Uses the database clock, the same clock that stamps audit_log.at.
 */
async function recentCalls(sql: Sql, actor: Actor): Promise<{ calls: number; limited: boolean }> {
  return withUser(
    sql,
    actor,
    async ({ tx }) => {
      const rows = await tx<{ calls: number; limited: boolean }[]>`
        select count(*)::integer as calls,
               coalesce(bool_or(detail->>'error' = 'rate_limited'), false) as limited
        from nett.audit_log
        where owner_id = ${actor.userId} and actor_type = 'device' and actor_id = ${actor.id ?? ''}
          and action = 'ingest.sms' and at > now() - interval '1 minute'`;
      return one(rows);
    },
    { readOnly: true },
  );
}

const ERROR_RESPONSES: Record<NettErrorCode, (error: NettError) => Response> = {
  invalid_input: (error) => BAD_REQUEST(error.message),
  rate_limited: () => json({ error: 'rate_limited' }, 429, { 'retry-after': '60' }),
  permission_denied: () => json({ error: 'forbidden' }, 403),
  not_implemented: () => json({ error: 'unavailable' }, 503, { 'retry-after': '300' }),
  not_found: () => json({ error: 'internal' }, 500),
  conflict: () => json({ error: 'internal' }, 500),
  unsupported: () => json({ error: 'internal' }, 500),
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
    // Before any DB work: an OTP is never stored, logged or looked up.
    if (isOtp(body.text)) return json({ status: 'dropped' }, 202);

    const device = await resolveDeviceToken(deps.sql, token);
    if (device === null) return UNAUTHORIZED();
    const now = clock();
    const actor: Actor = {
      type: 'device',
      userId: device.userId,
      id: device.deviceId,
      label: device.deviceName,
    };
    const detail = { sender: body.sender, via: 'shortcut' };

    const { calls, limited } = await recentCalls(deps.sql, actor);
    if (calls >= INGEST_LIMITS.perDevicePerMinute) {
      // One audit row per window: repeated 429s must not become an unbounded write path.
      if (!limited) {
        await audit(deps.sql, actor, {
          action: 'ingest.sms',
          outcome: 'denied',
          detail: { ...detail, error: 'rate_limited' },
        });
      }
      return json({ error: 'rate_limited' }, 429, { 'retry-after': '60' });
    }

    try {
      const result = await audited(
        deps.sql,
        actor,
        {
          action: 'ingest.sms',
          now,
          detail,
          target: (r: IngestSmsResult) =>
            r.detail?.originalId === undefined ? undefined : { type: 'original', id: r.detail.originalId },
        },
        async (ctx) => {
          const problem = receivedAtProblem(body.receivedAt, now);
          if (problem !== null) throw new NettError('invalid_input', problem);
          return ingest(ctx, {
            text: body.text,
            sender: body.sender,
            receivedAt: body.receivedAt,
            via: 'shortcut',
            deviceId: device.deviceId,
          });
        },
      );
      return resultResponse(result);
    } catch (error) {
      return statusFor(error);
    }
  };
}
