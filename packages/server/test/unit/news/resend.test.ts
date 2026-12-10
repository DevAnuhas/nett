/**
 * The Resend adapter (packages/server/src/news/resend.ts) against a stubbed fetch: what each call
 * sends, what each answer means, the bounded wait, and the webhook signature (signed here by the
 * documented Svix scheme with Web Crypto's `sign`, while the code under test uses `verify`). No
 * real key, address or request.
 */
import { describe, expect, it } from 'vitest';
import {
  RESEND_API,
  ResendError,
  WEBHOOK_TOLERANCE_MS,
  resendPort,
  verifyWebhookSignature,
} from '../../../src/news/resend.ts';
import type { OutgoingEmail } from '../../../src/news/resend.ts';

const KEY = 're_test_not_a_real_key_0000';

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

type Answer = Response | Error | 'hang';

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof Request) return input.url;
  return input instanceof URL ? input.href : input;
}

/** A request that never answers until it is aborted. */
async function hang(signal: AbortSignal | null | undefined): Promise<Response> {
  // oxlint-disable-next-line promise/avoid-new -- a request that never answers until aborted
  return new Promise<Response>((_resolve, reject) => {
    signal?.addEventListener('abort', () => {
      reject(new Error('aborted'));
    });
  });
}

/** A fetch that answers from a list, in order, and records each request. */
function stubFetch(answers: Answer[]): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const queue = [...answers];
  async function fake(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const raw = init?.body;
    const body: unknown = typeof raw === 'string' ? JSON.parse(raw) : null;
    seen.push({
      url: urlOf(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body,
    });
    const answer = queue.shift() ?? new Error('no answer queued');
    if (answer === 'hang') return hang(init?.signal);
    if (answer instanceof Error) throw answer;
    return answer;
  }
  return { fetch: fake, seen };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers });
}

function email(over: Partial<OutgoingEmail> = {}): OutgoingEmail {
  return {
    from: 'Nett <news@news.nettsavings.com>',
    to: 'reader@nett.test',
    replyTo: 'hello@nettsavings.com',
    subject: 'Confirm Nett news',
    html: '<p>Hello</p>',
    text: 'Hello',
    headers: {},
    idempotencyKey: 'confirmation-00000000-0000-4000-8000-000000000000',
    tags: [{ name: 'kind', value: 'confirmation' }],
    ...over,
  };
}

/** What each settled call ended in: 'ok', or the error's name. */
function settledNames(settled: PromiseSettledResult<unknown>[]): string[] {
  return settled.map((s) => {
    if (s.status === 'fulfilled') return 'ok';
    return s.reason instanceof Error ? s.reason.name : 'unknown';
  });
}

/** Each settled call's ResendError: [code, definite, retryAfterMs], or the value it answered. */
function resendFailures(settled: PromiseSettledResult<unknown>[]): unknown[] {
  return settled.map((s) => {
    if (s.status === 'fulfilled') return s.value;
    const error: unknown = s.reason;
    return error instanceof ResendError
      ? [error.code, error.definite, error.retryAfterMs]
      : 'not a ResendError';
  });
}

/** The messages of the settled calls' errors, joined. */
function messages(settled: PromiseSettledResult<unknown>[]): string {
  return settled
    .map((s) => (s.status === 'rejected' && s.reason instanceof Error ? s.reason.message : ''))
    .join(' ');
}

const FIELDS = {
  email: 'reader@nett.test',
  unsubscribed: false,
  properties: { banks: 'boc,sampath', setup: 'sms' },
};

/** A settled call: its value, or its error as text. */
function outcomeOf(result: PromiseSettledResult<unknown>): unknown {
  return result.status === 'rejected' ? String(result.reason) : result.value;
}

describe('resendPort: contacts', () => {
  it('updates a contact by its address, and creates it when Resend has none', async () => {
    const { fetch, seen } = stubFetch([
      json({ statusCode: 404, name: 'not_found', message: 'Contact not found' }, 404),
      json({ object: 'contact', id: 'c0ffee00-0000-4000-8000-000000000001' }),
    ]);
    const port = resendPort({ apiKey: KEY, fetch });
    await expect(port.upsertContact(FIELDS)).resolves.toStrictEqual({
      id: 'c0ffee00-0000-4000-8000-000000000001',
    });
    expect(
      seen.map((s) => [s.method, s.url, s.headers.authorization, s.headers['content-type'], s.body]),
    ).toStrictEqual([
      [
        'PATCH',
        `${RESEND_API}/contacts/reader%40nett.test`,
        `Bearer ${KEY}`,
        'application/json',
        { unsubscribed: false, properties: { banks: 'boc,sampath', setup: 'sms' } },
      ],
      [
        'POST',
        `${RESEND_API}/contacts`,
        `Bearer ${KEY}`,
        'application/json',
        {
          email: 'reader@nett.test',
          unsubscribed: false,
          properties: { banks: 'boc,sampath', setup: 'sms' },
        },
      ],
    ]);
  });

  it('takes the id from an update of an existing contact', async () => {
    const { fetch, seen } = stubFetch([json({ object: 'contact', id: 'contact-1' })]);
    await expect(resendPort({ apiKey: KEY, fetch }).upsertContact(FIELDS)).resolves.toStrictEqual({
      id: 'contact-1',
    });
    expect(seen.map((s) => s.method)).toStrictEqual(['PATCH']);
  });

  it('updates and deletes by id, and says when Resend has no such contact', async () => {
    const { fetch, seen } = stubFetch([
      json({ object: 'contact', id: 'contact-1' }),
      json({ name: 'not_found' }, 404),
      json({ object: 'contact', contact: 'contact-1', deleted: true }),
      json({ name: 'not_found' }, 404),
    ]);
    const port = resendPort({ apiKey: KEY, fetch });
    await expect(
      Promise.all([
        port.updateContact('contact-1', { unsubscribed: true }),
        port.updateContact('contact-2', { unsubscribed: true }),
      ]),
    ).resolves.toStrictEqual(['updated', 'absent']);
    await expect(
      Promise.all([port.deleteContact('contact-1'), port.deleteContact('contact-2')]),
    ).resolves.toStrictEqual(['deleted', 'absent']);
    expect(seen.map((s) => [s.method, s.url, s.body])).toStrictEqual([
      ['PATCH', `${RESEND_API}/contacts/contact-1`, { unsubscribed: true }],
      ['PATCH', `${RESEND_API}/contacts/contact-2`, { unsubscribed: true }],
      ['DELETE', `${RESEND_API}/contacts/contact-1`, null],
      ['DELETE', `${RESEND_API}/contacts/contact-2`, null],
    ]);
  });

  it('reads and unsubscribes the contact for an address, and says when Resend has none', async () => {
    const { fetch, seen } = stubFetch([
      json({ object: 'contact', id: 'contact-1', email: 'reader@nett.test', unsubscribed: true }),
      json({ name: 'not_found' }, 404),
      json({ object: 'contact', id: 'contact-1' }),
      json({ name: 'not_found' }, 404),
    ]);
    const port = resendPort({ apiKey: KEY, fetch });
    await expect(
      Promise.all([port.getContactByEmail('reader@nett.test'), port.getContactByEmail('nobody+x@nett.test')]),
    ).resolves.toStrictEqual([{ id: 'contact-1', unsubscribed: true }, 'absent']);
    await expect(
      Promise.all([
        port.unsubscribeByEmail('reader@nett.test'),
        port.unsubscribeByEmail('nobody+x@nett.test'),
      ]),
    ).resolves.toStrictEqual([{ id: 'contact-1' }, 'absent']);
    expect(seen.map((s) => [s.method, s.url, s.body])).toStrictEqual([
      ['GET', `${RESEND_API}/contacts/reader%40nett.test`, null],
      ['GET', `${RESEND_API}/contacts/nobody%2Bx%40nett.test`, null],
      // Only the switch: the properties Resend holds are left as they are.
      ['PATCH', `${RESEND_API}/contacts/reader%40nett.test`, { unsubscribed: true }],
      ['PATCH', `${RESEND_API}/contacts/nobody%2Bx%40nett.test`, { unsubscribed: true }],
    ]);
  });

  it('refuses what is not an address, and an answer that is not a contact', async () => {
    const { fetch, seen } = stubFetch([json({ object: 'contact', id: 'contact-1' })]);
    const port = resendPort({ apiKey: KEY, fetch });
    const settled = await Promise.allSettled([
      port.getContactByEmail('no-at-sign'),
      port.unsubscribeByEmail(`${'x'.repeat(250)}@nett.test`),
      port.getContactByEmail('reader@nett.test'),
    ]);
    expect(settled.map((result) => outcomeOf(result))).toStrictEqual([
      'RangeError: Resend: not an address',
      'RangeError: Resend: not an address',
      'ResendError: Resend: invalid_response',
    ]);
    expect(seen).toHaveLength(1);
  });

  it('counts a 404 as absent only when Resend names it not_found; any other 404 is a failure to retry', async () => {
    const { fetch } = stubFetch([
      new Response('<html>Not Found</html>', { status: 404, headers: { 'content-type': 'text/html' } }),
      json({ statusCode: 404, name: 'invalid_access', message: 'Nope' }, 404),
      new Response(null, { status: 404 }),
      json({ statusCode: 404, name: 'not_found', message: 'Contact not found' }, 404),
      new Response(null, { status: 404 }),
    ]);
    const port = resendPort({ apiKey: KEY, fetch });
    const settled = await Promise.allSettled([
      port.deleteContact('contact-1'),
      port.updateContact('contact-1', { unsubscribed: true }),
      port.getContact('contact-1'),
      port.deleteContact('contact-2'),
      port.upsertContact(FIELDS),
    ]);
    expect(resendFailures(settled)).toStrictEqual([
      ['http_404', true, null],
      ['invalid_access', true, null],
      ['http_404', true, null],
      'absent',
      ['http_404', true, null],
    ]);
  });

  it('refuses a contact id or an answer that is not one, without sending anything for the id', async () => {
    const { fetch, seen } = stubFetch([json({ object: 'contact' }), json({ id: 'has spaces' })]);
    const port = resendPort({ apiKey: KEY, fetch });
    const settled = await Promise.allSettled([
      port.deleteContact('../emails'),
      port.updateContact('a b', { unsubscribed: true }),
      port.upsertContact(FIELDS),
      port.upsertContact(FIELDS),
    ]);
    expect(settledNames(settled)).toStrictEqual(['RangeError', 'RangeError', 'ResendError', 'ResendError']);
    expect(seen).toHaveLength(2);
  });
});

describe('resendPort: sending', () => {
  it('sends one email with its idempotency key, headers and tags', async () => {
    const { fetch, seen } = stubFetch([json({ id: 'email-1' })]);
    const port = resendPort({ apiKey: KEY, fetch });
    const message = email({
      headers: {
        'List-Unsubscribe': '<https://sample.supabase.test/functions/v1/news/unsubscribe?u=x>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    await expect(port.sendEmail(message)).resolves.toStrictEqual({ id: 'email-1' });
    expect(
      seen.map((s) => [s.method, s.url, s.headers.authorization, s.headers['idempotency-key'], s.body]),
    ).toStrictEqual([
      [
        'POST',
        `${RESEND_API}/emails`,
        `Bearer ${KEY}`,
        'confirmation-00000000-0000-4000-8000-000000000000',
        {
          from: 'Nett <news@news.nettsavings.com>',
          to: ['reader@nett.test'],
          reply_to: 'hello@nettsavings.com',
          subject: 'Confirm Nett news',
          html: '<p>Hello</p>',
          text: 'Hello',
          headers: {
            'List-Unsubscribe': '<https://sample.supabase.test/functions/v1/news/unsubscribe?u=x>',
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
          tags: [{ name: 'kind', value: 'confirmation' }],
        },
      ],
    ]);
  });

  it('refuses an idempotency key or tag Resend would refuse, before sending', async () => {
    const { fetch, seen } = stubFetch([]);
    const port = resendPort({ apiKey: KEY, fetch });
    const settled = await Promise.allSettled([
      port.sendEmail(email({ idempotencyKey: '' })),
      port.sendEmail(email({ idempotencyKey: 'k'.repeat(257) })),
      port.sendEmail(email({ tags: [{ name: 'kind', value: 'has space' }] })),
    ]);
    expect(settledNames(settled)).toStrictEqual(['RangeError', 'RangeError', 'RangeError']);
    expect(seen).toHaveLength(0);
  });
});

describe('resendPort: failures', () => {
  it('names what failed with a code, and says whether Resend surely did nothing', async () => {
    const { fetch } = stubFetch([
      json({ statusCode: 429, name: 'rate_limit_exceeded', message: 'Too many requests' }, 429, {
        'retry-after': '2',
      }),
      json({ statusCode: 429, name: 'daily_quota_exceeded', message: 'Quota' }, 429),
      json({ statusCode: 422, name: 'validation_error', message: 'Invalid `to` field' }, 422),
      json({ statusCode: 409, name: 'concurrent_idempotent_requests', message: 'In progress' }, 409),
      json({ statusCode: 500, name: 'application_error', message: 'Oops' }, 500),
      new Response('not json', { status: 503 }),
      new Error('connection refused'),
    ]);
    const port = resendPort({ apiKey: KEY, fetch });
    const settled = await Promise.allSettled(Array.from({ length: 7 }, async () => port.sendEmail(email())));
    expect(resendFailures(settled)).toStrictEqual([
      ['rate_limit_exceeded', true, 2000],
      ['daily_quota_exceeded', true, null],
      ['validation_error', true, null],
      ['concurrent_idempotent_requests', false, null],
      ['application_error', false, null],
      ['http_503', false, null],
      ['unreachable', false, null],
    ]);
    // Never the address, the subject or Resend's message.
    expect(messages(settled)).not.toMatch(/reader|Confirm|Invalid|Oops/u);
  });

  it('gives up at its own deadline and on the caller’s signal', async () => {
    const { fetch } = stubFetch(['hang', 'hang']);
    const port = resendPort({ apiKey: KEY, fetch, timeoutMs: 20 });
    const caller = new AbortController();
    const asked = port.deleteContact('contact-1', { signal: caller.signal });
    caller.abort();
    const settled = await Promise.allSettled([port.deleteContact('contact-2'), asked]);
    expect(resendFailures(settled)).toStrictEqual([
      ['timeout', false, null],
      ['aborted', false, null],
    ]);
  });

  it('refuses an empty key', () => {
    expect(() => resendPort({ apiKey: ' ' })).toThrow(RangeError);
  });
});

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes));
}

function randomSecret(): string {
  return `whsec_${base64(crypto.getRandomValues(new Uint8Array(24)))}`;
}

/** Signs as Svix documents it: HMAC-SHA256 of `${id}.${timestamp}.${body}`, keyed by the secret's base64. */
async function svixSign(secret: string, id: string, timestamp: string, body: string): Promise<string> {
  const raw = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.codePointAt(0) ?? 0);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return `v1,${base64(new Uint8Array(mac))}`;
}

const SECRET = randomSecret();
const BODY = '{"type":"contact.updated","data":{"id":"contact-1","unsubscribed":true}}';
const SIGNED_AT = new Date('2026-12-10T08:00:00.000Z');
const TIMESTAMP = String(Math.floor(SIGNED_AT.getTime() / 1000));
const DELIVERY = 'msg_sample0000000000000000';

interface VerifyInput {
  secret?: string;
  id?: string | null;
  timestamp?: string | null;
  signature?: string | null;
  body?: string;
  now?: Date;
}

/** Checks a delivery signed with SECRET over BODY at SIGNED_AT, as the overrides change it. */
async function verify(over: VerifyInput): Promise<boolean> {
  const good = await svixSign(SECRET, DELIVERY, TIMESTAMP, BODY);
  return verifyWebhookSignature({
    secret: over.secret ?? SECRET,
    id: over.id === undefined ? DELIVERY : over.id,
    timestamp: over.timestamp === undefined ? TIMESTAMP : over.timestamp,
    signature: over.signature === undefined ? good : over.signature,
    body: new TextEncoder().encode(over.body ?? BODY),
    now: over.now ?? SIGNED_AT,
  });
}

describe('verifyWebhookSignature', () => {
  it('accepts Svix’s signature over the raw body, also among other signatures and versions', async () => {
    const good = await svixSign(SECRET, DELIVERY, TIMESTAMP, BODY);
    await expect(
      Promise.all([
        verify({}),
        verify({ signature: `v1,${base64(new TextEncoder().encode('other'))} ${good}` }),
        verify({ signature: `v2,abc ${good}` }),
        verify({ now: new Date(SIGNED_AT.getTime() + WEBHOOK_TOLERANCE_MS) }),
        verify({ now: new Date(SIGNED_AT.getTime() - WEBHOOK_TOLERANCE_MS) }),
      ]),
    ).resolves.toStrictEqual([true, true, true, true, true]);
  });

  it('refuses a changed body, id or time, another secret, a stale or future time, and anything missing', async () => {
    await expect(
      Promise.all([
        verify({ body: BODY.replace('true', 'false') }),
        verify({ body: `${BODY} ` }),
        verify({ id: 'msg_other' }),
        verify({ timestamp: String(Number(TIMESTAMP) + 1) }),
        verify({ secret: randomSecret() }),
        verify({ now: new Date(SIGNED_AT.getTime() + WEBHOOK_TOLERANCE_MS + 1000) }),
        verify({ now: new Date(SIGNED_AT.getTime() - WEBHOOK_TOLERANCE_MS - 1000) }),
        verify({ id: null }),
        verify({ timestamp: null }),
        verify({ signature: null }),
        verify({ signature: '' }),
        verify({ signature: 'v1,' }),
        verify({ signature: 'v1,not base64!' }),
        verify({ timestamp: 'soon' }),
        verify({ timestamp: `${TIMESTAMP}.5` }),
        verify({ id: 'msg with spaces' }),
        verify({ secret: 'not-a-whsec' }),
        verify({ secret: 'whsec_' }),
      ]),
    ).resolves.toStrictEqual(Array.from({ length: 18 }, () => false));
  });
});
