/**
 * Resend, as Nett's news reaches it (docs/email.md, D-158, D-176): a port for contacts and sends, a fetch
 * adapter for Resend's REST API, and the webhook's signature check. Every call runs in the `news`
 * and `jobs` functions, where the full-access key lives (D-180); tests pass a fake
 * (test/support/resend-fake.ts).
 *
 * API facts this relies on (resend.com/docs/api-reference, read 10 Dec 2026):
 * - PATCH  /contacts/{id or email}  { unsubscribed, properties }: { object, id }; 404 not_found.
 * - POST   /contacts                { email, unsubscribed, properties }: { object, id }.
 * - GET    /contacts/{id or email}: { object, id, email, unsubscribed, … }; 404 not_found.
 * - DELETE /contacts/{id or email}: { object, contact, deleted }; 404 not_found.
 *   Contacts are global (no audience id); `unsubscribed` is the global switch every Broadcast
 *   honours. Custom properties (`banks`, `setup`) are created once in the dashboard (strings).
 * - POST   /emails  { from, to[], reply_to, subject, html, text, headers, tags }: { id }. An
 *   Idempotency-Key (at most 256 characters) is kept 24 hours, so a retry never sends twice.
 * - Errors are { statusCode, name, message }: 4xx names include validation_error, not_found,
 *   rate_limit_exceeded and daily_quota_exceeded (429), concurrent_idempotent_requests (409). The
 *   names are listed at resend.com/docs/api-reference/errors; the body's shape is resend-node's
 *   ErrorResponse (github.com/resend/resend-node, src/interfaces.ts), both read 10 Dec 2026.
 * - Webhooks are signed by Svix (resend.com/docs/webhooks/verify-webhooks-requests and
 *   docs.svix.com/receiving/verifying-payloads/how-manual, read 10 Dec 2026): headers svix-id,
 *   svix-timestamp (seconds) and svix-signature (space-separated `v1,<base64>`); the signature is
 *   HMAC-SHA256 over `${id}.${timestamp}.${raw body}`, keyed by the base64 after `whsec_`.
 *
 * The adapter never logs, never keeps a body or an address in an error, never retries (the caller
 * does: the footer answers 503, the jobs back off), and gives up after a bounded time.
 */
import type { ContactFields } from '@nett/core/news.ts';
import { withinTime } from '../deadline.ts';
import { field, isJsonObject } from '../platform/json.ts';

export const RESEND_API = 'https://api.resend.com';

/** Long enough for Resend's usual answer, short enough for a request the person is waiting on. */
export const RESEND_TIMEOUT_MS = 8000;

/** How far a webhook's timestamp may be from now (Svix's libraries use five minutes). */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;

export interface CallOptions {
  /** Stops the call (the caller's own deadline). */
  signal?: AbortSignal;
}

/** One email as the `news` function sends it. */
export interface OutgoingEmail {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
  /** Extra headers: List-Unsubscribe and List-Unsubscribe-Post on news. */
  headers: Record<string, string>;
  /** Resend keeps it 24 hours: the same key never sends twice. At most 256 characters. */
  idempotencyKey: string;
  /** Resend's tags (ASCII letters, digits, `_` and `-`): which kind of email it is. */
  tags: { name: string; value: string }[];
}

export interface ResendPort {
  /** Updates the contact for this address, or creates it: Resend's contact id. */
  upsertContact: (fields: ContactFields, opts?: CallOptions) => Promise<{ id: string }>;
  /**
   * Updates a contact by id: 'updated', or 'absent' when Resend has no such contact. `unsubscribed`
   * is sent only when given: leaving it out keeps what Resend holds (an unsubscribe made there).
   */
  updateContact: (
    id: string,
    fields: { unsubscribed?: boolean; properties?: ContactFields['properties'] },
    opts?: CallOptions,
  ) => Promise<'updated' | 'absent'>;
  /** Reads whether a contact is unsubscribed at Resend, or 'absent' when Resend has no such contact. */
  getContact: (id: string, opts?: CallOptions) => Promise<{ unsubscribed: boolean } | 'absent'>;
  /** Reads the contact for an address: its id and whether it is unsubscribed, or 'absent'. */
  getContactByEmail: (
    email: string,
    opts?: CallOptions,
  ) => Promise<{ id: string; unsubscribed: boolean } | 'absent'>;
  /**
   * Unsubscribes the contact for an address, its properties untouched: its id, or 'absent' when
   * Resend has none (nothing to do).
   */
  unsubscribeByEmail: (email: string, opts?: CallOptions) => Promise<{ id: string } | 'absent'>;
  /** Deletes a contact by id: 'deleted', or 'absent' when Resend has none (also done). */
  deleteContact: (id: string, opts?: CallOptions) => Promise<'deleted' | 'absent'>;
  /** Sends one email: Resend's email id. */
  sendEmail: (email: OutgoingEmail, opts?: CallOptions) => Promise<{ id: string }>;
}

export type ResendFailure = 'timeout' | 'aborted' | 'unreachable' | 'http' | 'invalid_response';

/** A name Resend gives an error (`validation_error`), when it is one: never its message. */
const ERROR_NAME = /^[a-z][a-z0-9_]{0,63}$/u;

/** Resend could not answer usefully. Carries a status, Resend's error name and a wait; never a body. */
export class ResendError extends Error {
  override name = 'ResendError';
  readonly failure: ResendFailure;
  readonly status: number | null;
  /** Resend's own name for the error (`daily_quota_exceeded`), when it gave one. */
  readonly resendName: string | null;
  /** How long Resend asked to wait (429 Retry-After), in ms. */
  readonly retryAfterMs: number | null;

  constructor(
    failure: ResendFailure,
    opts: { status?: number; resendName?: string | null; retryAfterMs?: number | null } = {},
  ) {
    super(`Resend: ${failure}${opts.status === undefined ? '' : ` (${opts.status})`}`);
    this.failure = failure;
    this.status = opts.status ?? null;
    this.resendName = opts.resendName ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }

  /** A short code for job records and logs: Resend's error name, else `http_503`, `timeout`, … */
  get code(): string {
    if (this.resendName !== null) return this.resendName;
    return this.failure === 'http' && this.status !== null ? `http_${this.status}` : this.failure;
  }

  /**
   * Whether Resend surely did nothing: it answered with a refusal (4xx) other than a request still
   * in progress (409) or one that timed out (408). A send refused so is not counted against the day.
   */
  get definite(): boolean {
    return (
      this.failure === 'http' &&
      this.status !== null &&
      this.status >= 400 &&
      this.status < 500 &&
      this.status !== 408 &&
      this.status !== 409
    );
  }
}

/** The caller's own signal stopped the call (a job's budget, a request's deadline): not Resend failing. */
export function isResendStop(error: unknown): boolean {
  return error instanceof ResendError && error.failure === 'aborted';
}

/** Resend asked to slow down (429): stop for this run. */
export function isResendRateLimited(error: unknown): boolean {
  return error instanceof ResendError && error.status === 429;
}

/** How long Resend asked to wait, from its error. */
export function resendWaitMs(error: unknown): number | null {
  return error instanceof ResendError ? error.retryAfterMs : null;
}

export interface ResendConfig {
  /** The full-access key (`re_…`) for the news sender (docs/email.md). */
  apiKey: string;
  /** Default RESEND_API. */
  baseUrl?: string;
  /** Per request. Default RESEND_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Default globalThis.fetch. */
  fetch?: typeof fetch;
}

const CONTACT_ID = /^[A-Za-z0-9-]{1,64}$/u;

/** A Resend contact id as Nett stores and sends it: letters, digits and `-` (Resend's are UUIDs). */
export function isResendContactId(value: unknown): value is string {
  return typeof value === 'string' && CONTACT_ID.test(value);
}
const TAG = /^[A-Za-z0-9_-]{1,256}$/u;

function requireContactId(id: string): string {
  if (!isResendContactId(id)) throw new RangeError('Resend: not a contact id');
  return id;
}

/** An address as a path segment: Resend takes an address wherever it takes a contact id. */
function addressPath(email: string): string {
  if (!email.includes('@') || email.length > 254) throw new RangeError('Resend: not an address');
  return `/contacts/${encodeURIComponent(email)}`;
}

/** A contact as GET answers it: its id and whether it is unsubscribed. */
async function contactOf(response: Response): Promise<{ id: string; unsubscribed: boolean }> {
  const body = await jsonBody(response);
  const id = isJsonObject(body) ? field(body, 'id') : null;
  const unsubscribed = isJsonObject(body) ? field(body, 'unsubscribed') : null;
  if (!isResendContactId(id) || typeof unsubscribed !== 'boolean') throw new ResendError('invalid_response');
  return { id, unsubscribed };
}

function checkEmail(email: OutgoingEmail): void {
  if (email.idempotencyKey.length === 0 || email.idempotencyKey.length > 256) {
    throw new RangeError('Resend: the idempotency key must be 1 to 256 characters');
  }
  if (!email.tags.every((t) => TAG.test(t.name) && TAG.test(t.value))) {
    throw new RangeError('Resend: a tag holds a character Resend refuses');
  }
}

/** The wait a 429 asks for: Retry-After, in seconds. */
function retryAfterMs(response: Response): number | null {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

/** A failed answer as an error: its body read only for Resend's error name, then dropped. */
async function failureOf(response: Response): Promise<ResendError> {
  let resendName: string | null = null;
  try {
    const body: unknown = await response.json();
    const name = isJsonObject(body) ? field(body, 'name') : null;
    resendName = typeof name === 'string' && ERROR_NAME.test(name) ? name : null;
  } catch {
    resendName = null;
  }
  return new ResendError('http', {
    status: response.status,
    resendName,
    retryAfterMs: response.status === 429 ? retryAfterMs(response) : null,
  });
}

async function jsonBody(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    throw new ResendError('invalid_response');
  }
}

/** The `id` of an answer, when it is a contact or email id. */
async function idOf(response: Response): Promise<{ id: string }> {
  const body = await jsonBody(response);
  const id = isJsonObject(body) ? field(body, 'id') : null;
  if (!isResendContactId(id)) throw new ResendError('invalid_response');
  return { id };
}

/** An answer whose body Nett does not need. */
async function done(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => null);
}

export function resendPort(config: ResendConfig): ResendPort {
  if (config.apiKey.trim() === '') throw new RangeError('Resend: the API key is empty');
  const base = (config.baseUrl ?? RESEND_API).replace(/\/+$/u, '');
  const timeoutMs = config.timeoutMs ?? RESEND_TIMEOUT_MS;
  const doFetch = config.fetch ?? globalThis.fetch;
  const auth = { authorization: `Bearer ${config.apiKey}`, accept: 'application/json' };

  /**
   * One request within the timeout; null only when Resend answers 404 with its own error naming
   * `not_found` (the contact does not exist). Any other 404 (no body, another name, a proxy's page)
   * is a failure to retry: it must never clear a contact id or finish a deletion.
   */
  async function request(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    opts: CallOptions & { body?: unknown; headers?: Record<string, string> },
  ): Promise<Response | null> {
    const headers =
      opts.body === undefined
        ? { ...auth }
        : { ...auth, 'content-type': 'application/json', ...opts.headers };
    const response = await withinTime(
      async (deadline) => {
        const signal = opts.signal === undefined ? deadline : AbortSignal.any([deadline, opts.signal]);
        try {
          return await doFetch(`${base}${path}`, {
            method,
            headers,
            body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
            signal,
          });
        } catch {
          if (deadline.aborted) throw new ResendError('timeout');
          if (opts.signal?.aborted === true) throw new ResendError('aborted');
          throw new ResendError('unreachable');
        }
      },
      timeoutMs,
      () => new ResendError('timeout'),
    );
    if (!response.ok) {
      const failure = await failureOf(response);
      if (failure.status === 404 && failure.resendName === 'not_found') return null;
      throw failure;
    }
    return response;
  }

  return {
    async upsertContact(fields, opts = {}) {
      const change = { unsubscribed: fields.unsubscribed, properties: fields.properties };
      const updated = await request('PATCH', `/contacts/${encodeURIComponent(fields.email)}`, {
        ...opts,
        body: change,
      });
      if (updated !== null) return idOf(updated);
      const created = await request('POST', '/contacts', {
        ...opts,
        body: { email: fields.email, ...change },
      });
      if (created === null) throw new ResendError('http', { status: 404, resendName: 'not_found' });
      return idOf(created);
    },

    async updateContact(id, fields, opts = {}) {
      const response = await request('PATCH', `/contacts/${requireContactId(id)}`, { ...opts, body: fields });
      if (response === null) return 'absent';
      await done(response);
      return 'updated';
    },

    async getContact(id, opts = {}) {
      const response = await request('GET', `/contacts/${requireContactId(id)}`, opts);
      if (response === null) return 'absent';
      const { unsubscribed } = await contactOf(response);
      return { unsubscribed };
    },

    async getContactByEmail(email, opts = {}) {
      const response = await request('GET', addressPath(email), opts);
      return response === null ? 'absent' : contactOf(response);
    },

    async unsubscribeByEmail(email, opts = {}) {
      const response = await request('PATCH', addressPath(email), { ...opts, body: { unsubscribed: true } });
      return response === null ? 'absent' : idOf(response);
    },

    async deleteContact(id, opts = {}) {
      const response = await request('DELETE', `/contacts/${requireContactId(id)}`, opts);
      if (response === null) return 'absent';
      await done(response);
      return 'deleted';
    },

    async sendEmail(email, opts = {}) {
      checkEmail(email);
      const response = await request('POST', '/emails', {
        ...opts,
        headers: { 'idempotency-key': email.idempotencyKey },
        body: {
          from: email.from,
          to: [email.to],
          reply_to: email.replyTo,
          subject: email.subject,
          html: email.html,
          text: email.text,
          headers: email.headers,
          tags: email.tags,
        },
      });
      if (response === null) throw new ResendError('http', { status: 404, resendName: 'not_found' });
      return idOf(response);
    },
  };
}

const WEBHOOK_ID = /^[A-Za-z0-9_.:-]{1,128}$/u;
const WEBHOOK_TIMESTAMP = /^\d{1,12}$/u;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

function base64Bytes(text: string): Uint8Array<ArrayBuffer> | null {
  if (!BASE64.test(text) || text.length % 4 !== 0) return null;
  try {
    return Uint8Array.from(atob(text), (c) => c.codePointAt(0) ?? 0);
  } catch {
    return null;
  }
}

/** The HMAC key a `whsec_…` secret holds, or null when it holds none. */
async function webhookKey(secret: string): Promise<CryptoKey | null> {
  if (!secret.startsWith('whsec_')) return null;
  const raw = base64Bytes(secret.slice('whsec_'.length));
  if (raw === null || raw.length === 0) return null;
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
}

/**
 * Whether a webhook request is Resend's (Svix's scheme, see the module comment): a known delivery
 * id, a timestamp within WEBHOOK_TOLERANCE_MS of `now`, and one `v1` signature that is the
 * HMAC-SHA256 of `${id}.${timestamp}.${body}` under the secret, checked by Web Crypto's verify
 * (constant time). The body is the raw bytes received: parsed and re-serialised JSON would differ.
 */
export async function verifyWebhookSignature(input: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: Uint8Array;
  now: Date;
}): Promise<boolean> {
  const { id, timestamp, signature } = input;
  if (id === null || timestamp === null || signature === null) return false;
  if (!WEBHOOK_ID.test(id) || !WEBHOOK_TIMESTAMP.test(timestamp)) return false;
  if (Math.abs(input.now.getTime() - Number(timestamp) * 1000) > WEBHOOK_TOLERANCE_MS) return false;
  const key = await webhookKey(input.secret);
  if (key === null) return false;
  const prefix = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(prefix.length + input.body.length);
  signed.set(prefix);
  signed.set(input.body, prefix.length);
  const candidates = signature
    .split(' ')
    .filter((part) => part.startsWith('v1,'))
    .map((part) => base64Bytes(part.slice(3)))
    .filter((bytes): bytes is Uint8Array<ArrayBuffer> => bytes !== null);
  const checks = await Promise.all(
    candidates.map(async (bytes) => crypto.subtle.verify('HMAC', key, bytes, signed)),
  );
  return checks.includes(true);
}
