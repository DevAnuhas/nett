/**
 * The `billing` function's handler over real Request/Response objects (docs/billing.md §5): one
 * path, the Authorization value compared before anything is read or stored, a 64 KiB body, status
 * words only, and 503 whenever RevenueCat should retry. A RevenueCat double answers.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { WEBHOOK_MAX_BYTES, createBillingHandler } from '../../../src/billing/webhook-http.ts';
import { RevenueCatError } from '../../../src/billing/revenuecat.ts';
import { fakeRevenueCat, liveEntitlement } from '../../support/revenuecat-fake.ts';
import type { FakeRevenueCat } from '../../support/revenuecat-fake.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { eventId } from './kit.ts';

const AUTH = 'Bearer sample-webhook-auth-0123456789abcdef0123';
const URL_PATH = 'http://localhost/billing/revenuecat';

function request(
  body: unknown,
  opts: { auth?: string | null; method?: string; url?: string; headers?: Record<string, string> } = {},
): Request {
  const auth = opts.auth === undefined ? AUTH : opts.auth;
  const method = opts.method ?? 'POST';
  return new Request(opts.url ?? URL_PATH, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(auth === null ? {} : { authorization: auth }),
      ...opts.headers,
    },
    ...(method === 'GET' || method === 'HEAD'
      ? {}
      : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

function event(over: Record<string, unknown> = {}): { api_version: string; event: Record<string, unknown> } {
  return {
    api_version: '1.0',
    event: { id: eventId(), type: 'RENEWAL', environment: 'PRODUCTION', ...over },
  };
}

function idOf(body: { event: Record<string, unknown> }): string {
  return String(body.event.id);
}

async function answer(response: Response): Promise<[number, unknown]> {
  const text = await response.text();
  return [response.status, text === '' ? null : (JSON.parse(text) as unknown)];
}

async function stored(id: string): Promise<number> {
  const [row] = await testSql()<
    { n: number }[]
  >`select count(*)::int as n from nett.billing_events where event_id = ${id}`;
  return row?.n ?? 0;
}

function handler(store: FakeRevenueCat, webhookAuth: string | null = AUTH, errors: unknown[] = []) {
  return createBillingHandler({
    sql: testSql(),
    port: store,
    webhookAuth,
    onError: (error) => {
      errors.push(error);
    },
  });
}

describe('the billing function', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  it('applies an event for a person: 200 applied, and nothing else in the body', async () => {
    const user = await person('http-apply');
    const store = fakeRevenueCat();
    store.answer(user.userId, liveEntitlement());
    const body = event({ app_user_id: user.userId, original_app_user_id: user.userId });
    await expect(answer(await handler(store)(request(body)))).resolves.toStrictEqual([
      200,
      { status: 'applied' },
    ]);
    expect(store.reads).toStrictEqual([user.userId]);
  });

  it('answers a retry of the same event as a duplicate', async () => {
    const user = await person('http-dup');
    const store = fakeRevenueCat();
    const body = event({ app_user_id: user.userId });
    await handler(store)(request(body));
    await expect(answer(await handler(store)(request(body)))).resolves.toStrictEqual([
      200,
      { status: 'duplicate' },
    ]);
  });

  it('answers the test event without storing anything', async () => {
    const body = event({ type: 'TEST', app_user_id: crypto.randomUUID() });
    await expect(answer(await handler(fakeRevenueCat())(request(body)))).resolves.toStrictEqual([
      200,
      { status: 'test' },
    ]);
    await expect(stored(idOf(body))).resolves.toBe(0);
  });

  it('ignores an id that is no person with 200, so RevenueCat stops retrying', async () => {
    const body = event({ app_user_id: '$RCAnonymousID:0b6f4f3e5a524b7e9d213f0c1d2e4a51' });
    await expect(answer(await handler(fakeRevenueCat())(request(body)))).resolves.toStrictEqual([
      200,
      { status: 'ignored' },
    ]);
  });

  it('answers 503 when RevenueCat cannot be read, keeping nothing, so the retry works', async () => {
    const user = await person('http-down');
    const store = fakeRevenueCat();
    store.answer(user.userId, new RevenueCatError('timeout'));
    const errors: unknown[] = [];
    const body = event({ app_user_id: user.userId });
    await expect(answer(await handler(store, AUTH, errors)(request(body)))).resolves.toStrictEqual([
      503,
      { status: 'unavailable' },
    ]);
    await expect(stored(idOf(body))).resolves.toBe(0);
    expect(errors).toStrictEqual([expect.any(RevenueCatError)]);
  });

  it('answers 503 busy while another delivery of the event is still working', async () => {
    const body = event({ app_user_id: crypto.randomUUID() });
    await testSql()`select nett.billing_event_begin(${idOf(body)}, 'RENEWAL', 'production', now())`;
    await expect(answer(await handler(fakeRevenueCat())(request(body)))).resolves.toStrictEqual([
      503,
      { status: 'busy' },
    ]);
  });

  it.each([
    ['no Authorization', null],
    ['a wrong value', 'Bearer not-the-webhook-auth-value-0123456789'],
    ['the value with a different case', AUTH.toUpperCase()],
    ['the value with a suffix', `${AUTH}x`],
    ['the token without its scheme', AUTH.replace('Bearer ', '')],
  ])('refuses %s with a bare 401, storing nothing and reading nobody', async (_what, auth) => {
    const store = fakeRevenueCat();
    const user = await person('http-401');
    const body = event({ app_user_id: user.userId });
    const response = await handler(store)(request(body, { auth }));
    await expect(answer(response)).resolves.toStrictEqual([401, null]);
    await expect(stored(idOf(body))).resolves.toBe(0);
    expect(store.reads).toStrictEqual([]);
  });

  it.each([null, ''])('refuses everything when the secret is not configured (%j)', async (secret) => {
    const body = event({ type: 'TEST' });
    await expect(answer(await handler(fakeRevenueCat(), secret)(request(body)))).resolves.toStrictEqual([
      401,
      null,
    ]);
    await expect(
      answer(await handler(fakeRevenueCat(), secret)(request(body, { auth: '' }))),
    ).resolves.toStrictEqual([401, null]);
  });

  it('refuses a body over 64 KiB with 413, before parsing it', async () => {
    const body = event({ padding: 'x'.repeat(WEBHOOK_MAX_BYTES) });
    await expect(answer(await handler(fakeRevenueCat())(request(body)))).resolves.toStrictEqual([
      413,
      { status: 'too_large' },
    ]);
    await expect(stored(idOf(body))).resolves.toBe(0);
  });

  it.each([
    ['not JSON', '{"event":'],
    ['no event', { api_version: '1.0' }],
    ['an event without an id', { event: { type: 'RENEWAL' } }],
  ])('answers %s with 400 invalid', async (_what, body) => {
    await expect(answer(await handler(fakeRevenueCat())(request(body)))).resolves.toStrictEqual([
      400,
      { status: 'invalid' },
    ]);
  });

  it('checks the Authorization before the body: a bad call with junk is 401, not 400', async () => {
    await expect(
      answer(await handler(fakeRevenueCat())(request('junk', { auth: 'Bearer nope' }))),
    ).resolves.toStrictEqual([401, null]);
  });

  it.each([
    ['another path', 'http://localhost/billing/other', 'POST'],
    ['the function root', 'http://localhost/billing', 'POST'],
    ['a path below', 'http://localhost/billing/revenuecat/extra', 'POST'],
  ])('answers %s with 404', async (_what, url, method) => {
    await expect(
      answer(await handler(fakeRevenueCat())(request(event(), { url, method }))),
    ).resolves.toStrictEqual([404, { status: 'not_found' }]);
  });

  it.each(['GET', 'PUT', 'DELETE'])(
    'answers %s on the webhook path with 405, allowing POST',
    async (method) => {
      const response = await handler(fakeRevenueCat())(request(event(), { method }));
      expect(response.headers.get('allow')).toBe('POST');
      await expect(answer(response)).resolves.toStrictEqual([405, { status: 'method_not_allowed' }]);
    },
  );

  it('never caches an answer', async () => {
    const response = await handler(fakeRevenueCat())(request(event({ type: 'TEST' })));
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers 503 and logs when the database fails, keeping nothing processing', async () => {
    const errors: unknown[] = [];
    const broken = createBillingHandler({
      sql: testSql(),
      port: fakeRevenueCat(),
      webhookAuth: AUTH,
      now: () => new Date(Number.NaN),
      onError: (error) => {
        errors.push(error);
      },
    });
    const body = event({ app_user_id: crypto.randomUUID() });
    await expect(answer(await broken(request(body)))).resolves.toStrictEqual([
      503,
      { status: 'unavailable' },
    ]);
    expect(errors).toHaveLength(1);
    await expect(stored(idOf(body))).resolves.toBe(0);
  });
});
