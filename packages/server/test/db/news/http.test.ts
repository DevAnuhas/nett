/**
 * The `news` function's handler (news/http.ts) with real Requests against the database and a fake
 * Resend: the routes, form posts answered with 303 to the website, JSON for `Accept:
 * application/json`, CORS for the website only, the body limits, the one-click unsubscribe, and the
 * Resend webhook's signature. Each test owns its addresses, IPs and UTC day.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../../../src/db.ts';
import type { Sql } from '../../../src/db.ts';
import { createNewsHandler } from '../../../src/news/http.ts';
import type { NewsHandlerDeps } from '../../../src/news/http.ts';
import { unsubscribeToken } from '../../../src/news/tokens.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { TEST_DATABASE_URL, asUser, deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  TOKEN_SECRET,
  address,
  confirmedUser,
  footerSubscriber,
  forgetAddress,
  newsDeps,
  newsDays,
  forgetDeliveries,
  subscriberOf,
  testIp,
  tokenSentTo,
} from './kit.ts';

// Supabase hands the function its path without /functions/v1.
const BASE = 'https://sampleref.supabase.test';
const SITE = 'https://nettsavings.com';
const WEBHOOK_SECRET = `whsec_${btoa('sample-webhook-signing-secret-01')}`;
/** This file's webhook delivery ids all start so, for its afterAll to remove them. */
const DELIVERIES = `msg_http_${crypto.randomUUID().slice(0, 8)}_`;

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes));
}

/** Signs a body as Resend's Svix does (HMAC-SHA256 of `${id}.${timestamp}.${body}`). */
async function signed(
  body: string,
  at: Date,
  id = `${DELIVERIES}${crypto.randomUUID().slice(0, 8)}`,
): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(at.getTime() / 1000));
  const raw = Uint8Array.from(atob(WEBHOOK_SECRET.slice('whsec_'.length)), (c) => c.codePointAt(0) ?? 0);
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return {
    'content-type': 'application/json',
    'svix-id': id,
    'svix-timestamp': timestamp,
    'svix-signature': `v1,${base64(new Uint8Array(mac))}`,
  };
}

function handlerFor(
  resend: FakeResend,
  at: Date,
  over: Partial<NewsHandlerDeps> = {},
): (r: Request) => Promise<Response> {
  return createNewsHandler({
    ...newsDeps(resend, { now: () => at }),
    webhookSecret: WEBHOOK_SECRET,
    ...over,
  });
}

function form(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': testIp(), ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}

function jsonPost(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      origin: SITE,
      'x-forwarded-for': testIp(),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function seen(res: Response): Promise<{ status: number; location: string | null; body: unknown }> {
  const text = await res.text();
  return {
    status: res.status,
    location: res.headers.get('location'),
    body: text === '' ? null : JSON.parse(text),
  };
}

/** A browser's CORS preflight for the footer's JSON post. */
function preflight(origin: string): Request {
  return new Request(`${BASE}/news/subscribe`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    },
  });
}

describe('news function', () => {
  const addresses: string[] = [];
  const users: TestUser[] = [];
  const days = newsDays();
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await Promise.all(addresses.map(async (email) => forgetAddress(admin, email)));
    await days.forget(admin);
    await forgetDeliveries(admin, DELIVERIES);
    await admin.end({ timeout: 5 });
  });

  function own(label: string): string {
    const email = address(label);
    addresses.push(email);
    return email;
  }

  it('answers the footer’s form with 303 to the website’s pages, and JSON with codes', async () => {
    const resend = fakeResend();
    const handle = handlerFor(resend, days.take());
    const results = await Promise.all([
      handle(
        form('/news/subscribe', {
          email: own('news-http-form'),
          source: 'footer',
          consent_version: 'footer-v1',
        }),
      ),
      handle(form('/news/subscribe', { email: 'nope', source: 'footer', consent_version: 'footer-v1' })),
      handle(
        jsonPost('/news/subscribe', {
          email: own('news-http-json'),
          source: 'footer',
          consent_version: 'footer-v1',
        }),
      ),
      handle(jsonPost('/news/subscribe', { email: 'nope', source: 'footer', consent_version: 'footer-v1' })),
    ]);
    await expect(Promise.all(results.map(async (r) => seen(r)))).resolves.toStrictEqual([
      { status: 303, location: `${SITE}/news/check-your-email`, body: null },
      { status: 303, location: `${SITE}/news/form-error`, body: null },
      { status: 202, location: null, body: { status: 'sent' } },
      { status: 400, location: null, body: { status: 'invalid' } },
    ]);
    expect(results[2]?.headers.get('access-control-allow-origin')).toBe(SITE);
    expect(results.every((r) => r.headers.get('cache-control') === 'no-store')).toBe(true);
  });

  it('says try tomorrow over the day’s cap', async () => {
    const resend = fakeResend();
    const handle = createNewsHandler({
      ...newsDeps(resend, { now: days.take, cap: 0 }),
      webhookSecret: WEBHOOK_SECRET,
    });
    const res = await handle(
      jsonPost('/news/subscribe', {
        email: own('news-http-cap'),
        source: 'footer',
        consent_version: 'footer-v1',
      }),
    );
    await expect(seen(res)).resolves.toStrictEqual({
      status: 429,
      location: null,
      body: { status: 'try_tomorrow' },
    });
  });

  it('confirms by the token the email carried, and says when a link is spent', async () => {
    const resend = fakeResend();
    const at = days.take();
    const handle = handlerFor(resend, at);
    const email = own('news-http-confirm');
    await handle(form('/news/subscribe', { email, source: 'footer', consent_version: 'footer-v1' }));
    const t = tokenSentTo(resend, email);
    const results = [
      await seen(await handle(form('/news/confirm', { t }))),
      await seen(await handle(jsonPost('/news/confirm', { t: 'A'.repeat(43) }))),
      await seen(await handle(form('/news/confirm', { t: 'short' }))),
    ];
    const subscriber = await footerSubscriber(email);
    expect({ results, state: subscriber?.state }).toStrictEqual({
      results: [
        { status: 303, location: `${SITE}/news/confirmed`, body: null },
        { status: 410, location: null, body: { status: 'expired' } },
        { status: 303, location: `${SITE}/news/link-expired`, body: null },
      ],
      state: 'subscribed',
    });
  });

  it('unsubscribes in one click with a plain 200, and from the website’s page with a 303', async () => {
    const resend = fakeResend();
    const at = days.take();
    const handle = handlerFor(resend, at);
    const [oneClick, fromPage] = await Promise.all([
      confirmedUser('news-http-oneclick'),
      confirmedUser('news-http-page'),
    ]);
    users.push(oneClick, fromPage);
    for (const user of [oneClick, fromPage]) {
      // oxlint-disable-next-line no-await-in-loop -- two people, one after the other
      await testOptIn(user, at);
    }
    const [a, b] = await Promise.all([subscriberOf(oneClick.userId), subscriberOf(fromPage.userId)]);
    const tokenA = await unsubscribeToken(TOKEN_SECRET, String(a?.id));
    const tokenB = await unsubscribeToken(TOKEN_SECRET, String(b?.id));
    const results = [
      await seen(
        await handle(
          new Request(`${BASE}/news/unsubscribe?u=${encodeURIComponent(tokenA)}`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: 'List-Unsubscribe=One-Click',
          }),
        ),
      ),
      await seen(await handle(form('/news/unsubscribe', { u: tokenB }, { origin: SITE }))),
      await seen(await handle(form('/news/unsubscribe', { u: 'forged' }, { origin: SITE }))),
    ];
    const states = await Promise.all([subscriberOf(oneClick.userId), subscriberOf(fromPage.userId)]);
    expect({ results, states: states.map((s) => s?.state) }).toStrictEqual({
      results: [
        { status: 200, location: null, body: { status: 'unsubscribed' } },
        { status: 303, location: `${SITE}/news/unsubscribed`, body: null },
        { status: 303, location: `${SITE}/news/form-error`, body: null },
      ],
      states: ['withdrawn', 'withdrawn'],
    });
  });

  it('refuses another site’s browser, oversized and unreadable bodies, other methods and paths', async () => {
    const resend = fakeResend();
    const handle = handlerFor(resend, days.take());
    const results = await Promise.all([
      handle(
        form(
          '/news/subscribe',
          { email: own('news-http-xsite'), source: 'footer', consent_version: 'v1' },
          { origin: 'https://elsewhere.example' },
        ),
      ),
      handle(
        form('/news/subscribe', {
          email: own('news-http-big'),
          source: 'footer',
          consent_version: 'v1',
          pad: 'x'.repeat(9000),
        }),
      ),
      handle(
        new Request(`${BASE}/news/subscribe`, {
          method: 'POST',
          headers: { 'content-type': 'text/plain', accept: 'application/json' },
          body: 'email=x',
        }),
      ),
      handle(new Request(`${BASE}/news/subscribe`, { method: 'GET' })),
      handle(new Request(`${BASE}/news/resend-webhook`, { method: 'GET' })),
      handle(new Request(`${BASE}/news/elsewhere`, { method: 'POST' })),
    ]);
    await expect(Promise.all(results.map(async (r) => seen(r)))).resolves.toStrictEqual([
      { status: 303, location: `${SITE}/news/form-error`, body: null },
      { status: 303, location: `${SITE}/news/form-error`, body: null },
      { status: 400, location: null, body: { status: 'invalid' } },
      { status: 405, location: null, body: { status: 'method_not_allowed' } },
      { status: 405, location: null, body: { status: 'method_not_allowed' } },
      { status: 404, location: null, body: { status: 'not_found' } },
    ]);
    expect(resend.sent).toStrictEqual([]);
  });

  it('answers the website’s preflight, and nobody else’s', async () => {
    const handle = handlerFor(fakeResend(), days.take());
    const [ours, theirs] = await Promise.all([
      handle(preflight(SITE)),
      handle(preflight('https://elsewhere.example')),
    ]);
    expect([
      ours.status,
      ours.headers.get('access-control-allow-origin'),
      ours.headers.get('access-control-allow-methods'),
      theirs.status,
      theirs.headers.get('access-control-allow-origin'),
    ]).toStrictEqual([204, SITE, 'POST', 204, null]);
  });

  it('applies a signed Resend event, and refuses a bad signature or a missing secret', async () => {
    const resend = fakeResend();
    const at = days.take();
    const user = await confirmedUser('news-http-hook');
    users.push(user);
    await testOptIn(user, at);
    const later = new Date(at.getTime() + 60_000);
    const body = JSON.stringify({
      type: 'email.complained',
      created_at: later.toISOString(),
      data: { from: 'Nett <news@news.nettsavings.com>', to: [user.email], email_id: 'email-sample' },
    });
    const headers = await signed(body, later);
    const notAnEvent = '{"type":"email.bounced"}';
    const post = (h: Record<string, string>, b = body): Request =>
      new Request(`${BASE}/news/resend-webhook`, { method: 'POST', headers: h, body: b });
    const handle = handlerFor(resend, later);
    const results = [
      await seen(await handle(post({ ...headers, 'svix-signature': 'v1,AAAA' }))),
      await seen(await handlerFor(resend, later, { webhookSecret: null })(post(headers))),
      await seen(await handle(post(headers, `${body} `))),
      await seen(await handle(post(headers))),
      await seen(await handle(post(headers))),
      await seen(await handle(post(await signed(notAnEvent, later), notAnEvent))),
    ];
    const row = await subscriberOf(user.userId);
    expect({ results, state: row?.state }).toStrictEqual({
      results: [
        { status: 401, location: null, body: null },
        { status: 401, location: null, body: null },
        { status: 401, location: null, body: null },
        { status: 200, location: null, body: { status: 'applied' } },
        { status: 200, location: null, body: { status: 'duplicate' } },
        { status: 400, location: null, body: { status: 'invalid' } },
      ],
      state: 'withdrawn',
    });
  });

  it('answers 503 when the database cannot', async () => {
    const down = createDb(TEST_DATABASE_URL.replace(/:\d+\//u, ':1/'), { max: 1 });
    try {
      const resend = fakeResend();
      const handle = createNewsHandler({
        ...newsDeps(resend, { now: days.take, sql: down }),
        webhookSecret: WEBHOOK_SECRET,
      });
      const res = await handle(
        jsonPost('/news/subscribe', {
          email: own('news-http-down'),
          source: 'footer',
          consent_version: 'v1',
        }),
      );
      await expect(seen(res)).resolves.toStrictEqual({
        status: 503,
        location: null,
        body: { status: 'unavailable' },
      });
    } finally {
      await down.end({ timeout: 1 });
    }
  });
});

/** The person's own opt-in, as onboarding's save records it. */
async function testOptIn(user: TestUser, at: Date): Promise<void> {
  await asUser(user, async (ctx) => {
    await ctx.tx`select * from nett.news_record_my_consent(true, 'settings', 'settings-v1', ${at})`;
  });
}

/** RFC 8058 §8.3's example body, as printed (CRLF line ends): its delimiter lacks the leading `--`. */
const RFC8058_BOUNDARY = '---FormBoundaryjWmhtjORrn';
const RFC8058_BODY = [
  '---FormBoundaryjWmhtjORrn',
  'Content-Disposition: form-data; name="List-Unsubscribe"',
  '',
  'One-Click',
  '---FormBoundaryjWmhtjORrn--',
  '',
].join('\r\n');

/** A mail provider's one-click POST to the List-Unsubscribe URL: no Origin, no Accept, no cookies. */
function oneClickPost(token: string, body: { type: string | null; text: string }): Request {
  const headers: Record<string, string> = {};
  if (body.type !== null) headers['content-type'] = body.type;
  return new Request(`${BASE}/news/unsubscribe?u=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers,
    body: body.text,
  });
}

describe('news function: one-click unsubscribe (RFC 8058)', () => {
  const users: TestUser[] = [];
  const days = newsDays();

  afterAll(async () => {
    await deleteTestUsers(...users);
    const admin = supabaseAdminSql();
    await days.forget(admin);
    await admin.end({ timeout: 5 });
  });

  it('unsubscribes for every body a mail provider may send, with a plain 200 and never a redirect', async () => {
    const at = days.take();
    const bodies = [
      { type: `multipart/form-data; boundary=${RFC8058_BOUNDARY}`, text: RFC8058_BODY },
      { type: 'application/x-www-form-urlencoded', text: 'List-Unsubscribe=One-Click' },
      { type: null, text: '' },
      { type: 'text/plain', text: 'One-Click' },
    ];
    const people = await Promise.all(bodies.map(async (_, i) => confirmedUser(`news-oneclick-${String(i)}`)));
    users.push(...people);
    for (const person of people) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, each their own subscriber
      await testOptIn(person, at);
    }
    const ids = await Promise.all(people.map(async (p) => subscriberOf(p.userId)));
    const tokens = await Promise.all(ids.map(async (row) => unsubscribeToken(TOKEN_SECRET, String(row?.id))));
    const handle = handlerFor(fakeResend(), new Date(at.getTime() + 60_000));
    const results = await Promise.all(
      bodies.map(async (body, i) => seen(await handle(oneClickPost(String(tokens[i]), body)))),
    );
    const states = await Promise.all(people.map(async (p) => subscriberOf(p.userId)));
    expect({ results, states: states.map((s) => s?.state) }).toStrictEqual({
      results: bodies.map(() => ({ status: 200, location: null, body: { status: 'unsubscribed' } })),
      states: bodies.map(() => 'withdrawn'),
    });
  });

  it('answers a forged token with a plain 400, never a redirect, and changes nothing', async () => {
    const handle = handlerFor(fakeResend(), days.take());
    const forged = await unsubscribeToken('a-different-secret-0123456789abcdefgh', crypto.randomUUID());
    const res = await handle(
      oneClickPost(forged, { type: `multipart/form-data; boundary=${RFC8058_BOUNDARY}`, text: RFC8058_BODY }),
    );
    await expect(seen(res)).resolves.toStrictEqual({
      status: 400,
      location: null,
      body: { status: 'invalid' },
    });
  });

  it('answers a GET of the one-click URL with a 303 to the website’s page, and changes nothing', async () => {
    const at = days.take();
    const person = await confirmedUser('news-unsub-get');
    users.push(person);
    await testOptIn(person, at);
    const row = await subscriberOf(person.userId);
    const token = await unsubscribeToken(TOKEN_SECRET, String(row?.id));
    const handle = handlerFor(fakeResend(), new Date(at.getTime() + 60_000));
    const url = `${BASE}/news/unsubscribe?u=${encodeURIComponent(token)}`;
    const results = [
      await seen(await handle(new Request(url, { method: 'GET' }))),
      await seen(await handle(new Request(url, { method: 'HEAD' }))),
      await seen(await handle(new Request(`${BASE}/news/unsubscribe`, { method: 'GET' }))),
    ];
    const put = await handle(new Request(url, { method: 'PUT' }));
    const after = await subscriberOf(person.userId);
    expect({ results, put: [put.status, put.headers.get('allow')], state: after?.state }).toStrictEqual({
      results: [
        { status: 303, location: `${SITE}/news/unsubscribe?u=${encodeURIComponent(token)}`, body: null },
        { status: 303, location: `${SITE}/news/unsubscribe?u=${encodeURIComponent(token)}`, body: null },
        { status: 303, location: `${SITE}/news/form-error`, body: null },
      ],
      put: [405, 'GET, HEAD, POST, OPTIONS'],
      state: 'subscribed',
    });
  });

  it('refuses a valid token posted by another site’s browser or an opaque origin, and changes nothing', async () => {
    const at = days.take();
    const person = await confirmedUser('news-unsub-xsite');
    users.push(person);
    await testOptIn(person, at);
    const row = await subscriberOf(person.userId);
    const token = await unsubscribeToken(TOKEN_SECRET, String(row?.id));
    const handle = handlerFor(fakeResend(), new Date(at.getTime() + 60_000));
    const url = `${BASE}/news/unsubscribe?u=${encodeURIComponent(token)}`;
    const post = (origin: string, accept = '*/*'): Request =>
      new Request(url, {
        method: 'POST',
        headers: { origin, accept, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      });
    const results = [
      await seen(await handle(post('https://elsewhere.example'))),
      await seen(await handle(post('https://elsewhere.example', 'application/json'))),
      // A sandboxed frame or a redirected cross-site post sends `Origin: null`: not the website.
      await seen(await handle(post('null'))),
    ];
    const after = await subscriberOf(person.userId);
    expect({ results, state: after?.state }).toStrictEqual({
      results: [
        { status: 303, location: `${SITE}/news/form-error`, body: null },
        { status: 403, location: null, body: { status: 'forbidden' } },
        { status: 303, location: `${SITE}/news/form-error`, body: null },
      ],
      state: 'subscribed',
    });
  });

  it('reads the token from a multipart body when the website’s page posts it', async () => {
    const at = days.take();
    const person = await confirmedUser('news-unsub-multipart');
    users.push(person);
    await testOptIn(person, at);
    const row = await subscriberOf(person.userId);
    const body = new FormData();
    body.set('u', await unsubscribeToken(TOKEN_SECRET, String(row?.id)));
    const handle = handlerFor(fakeResend(), new Date(at.getTime() + 60_000));
    const res = await handle(
      new Request(`${BASE}/news/unsubscribe`, { method: 'POST', headers: { origin: SITE }, body }),
    );
    const after = await subscriberOf(person.userId);
    expect({ answer: await seen(res), state: after?.state }).toStrictEqual({
      answer: { status: 303, location: `${SITE}/news/unsubscribed`, body: null },
      state: 'withdrawn',
    });
  });
});
