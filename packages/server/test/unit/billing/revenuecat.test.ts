/**
 * The RevenueCat v2 adapter (docs/billing.md §5 step 5, §6): what it asks, how it maps RevenueCat's
 * answer for the `nett` entitlement onto the row, and how it fails. A scripted fetch stands in for
 * the API; nothing here reaches RevenueCat. Field names follow the v2 reference
 * (revenuecat.com/docs/api-v2: Customer, Subscription), read 10 Dec 2026.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENTITLEMENT } from '@nett/core/billing.ts';
import {
  REVENUECAT_API,
  RevenueCatError,
  entitlementFromRevenueCat,
  revenueCatPort,
} from '../../../src/billing/revenuecat.ts';

const USER = '0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51';
const T0 = Date.parse('2026-12-10T08:00:00.000Z');
const DAY = 86_400_000;
const NETT_ID = 'entl0a1b2c3d4e';

interface Sent {
  method: string;
  url: string;
  auth: string | null;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

/** What a call ended in: its error, or 'resolved'. */
async function caught(pending: Promise<unknown>): Promise<unknown> {
  try {
    await pending;
    return 'resolved';
  } catch (error) {
    return error;
  }
}

/** A fetch that never answers until its signal aborts; `seen` gets the signal it was given. */
function hangingFetch(seen: { signal?: AbortSignal } = {}) {
  return vi.fn<typeof globalThis.fetch>(
    async (_input, init) =>
      // oxlint-disable-next-line promise/avoid-new -- a request that waits for its signal
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal ?? undefined;
        seen.signal = signal;
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      }),
  );
}

/** A fetch that answers from a list, in order, and records what was asked. */
function scripted(...answers: (Response | Error | (() => Promise<Response>))[]) {
  const sent: Sent[] = [];
  const queue = [...answers];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const headers = new Headers(init?.headers);
    sent.push({ method: init?.method ?? 'GET', url: urlOf(input), auth: headers.get('authorization') });
    const next = queue.shift();
    if (next === undefined) throw new Error('no scripted answer left');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  });
  return { fetch, sent };
}

/** RevenueCat's v2 error for a customer it does not have (revenuecat.com/docs/api-v2, Errors). */
function missing(over: Record<string, unknown> = {}): Response {
  return Response.json(
    {
      type: 'resource_missing',
      param: 'customer_id',
      message: 'The resource with the specific ID does not exist.',
      retryable: false,
      doc_url: 'https://errors.rev.cat/resource-missing',
      ...over,
    },
    { status: 404 },
  );
}

function ok(body: unknown): Response {
  return Response.json(body, { status: 200 });
}

function status(code: number, headers: Record<string, string> = {}, body?: unknown): Response {
  return Response.json(body ?? { type: 'x' }, { status: code, headers });
}

function customer(active: { entitlement_id: string; expires_at: unknown }[] = []) {
  return {
    object: 'customer',
    id: USER,
    project_id: 'proj1a2b3c4d',
    first_seen_at: T0 - 30 * DAY,
    last_seen_at: T0,
    active_entitlements: {
      object: 'list',
      items: active.map((a) => ({ object: 'customer.active_entitlement', ...a })),
      next_page: null,
      url: '/v2/projects/proj1a2b3c4d/customers/x/active_entitlements',
    },
  };
}

/** RevenueCat's own id of the monthly product (v2's `product_id` is RevenueCat's, not the store's). */
const RC_PRODUCT = 'prod1a2b3c4d5e';

/**
 * A v2 subscription carrying the entitlement, whose product (RC_PRODUCT) has the store identifier
 * `storeIdentifier`, as RevenueCat nests it under the subscription's entitlements.
 */
function subscription(over: Record<string, unknown> = {}, storeIdentifier: unknown = 'nett.monthly') {
  return {
    object: 'subscription',
    id: `sub${Math.random().toString(36).slice(2, 10)}`,
    customer_id: USER,
    original_customer_id: USER,
    product_id: RC_PRODUCT,
    starts_at: T0 - 20 * DAY,
    current_period_starts_at: T0 - 6 * DAY,
    current_period_ends_at: T0 + 8 * DAY,
    ends_at: T0 + 8 * DAY,
    gives_access: true,
    pending_payment: false,
    auto_renewal_status: 'will_renew',
    status: 'active',
    environment: 'production',
    store: 'app_store',
    management_url: 'https://apps.apple.com/account/subscriptions',
    entitlements: {
      object: 'list',
      items: [
        {
          object: 'entitlement',
          id: NETT_ID,
          lookup_key: ENTITLEMENT,
          display_name: 'Nett',
          state: 'active',
          products: {
            object: 'list',
            items: [
              { object: 'product', id: RC_PRODUCT, store_identifier: storeIdentifier, type: 'subscription' },
            ],
            next_page: null,
            url: '/v2/x',
          },
        },
      ],
      next_page: null,
      url: '/v2/x',
    },
    ...over,
  };
}

function list(items: unknown[]) {
  return { object: 'list', items, next_page: null, url: '/v2/x' };
}

function port(fetch: typeof globalThis.fetch, over: { timeoutMs?: number } = {}) {
  return revenueCatPort({ secretKey: 'sk_sample_not_a_real_key', projectId: 'proj1a2b3c4d', fetch, ...over });
}

describe('entitlementFromRevenueCat', () => {
  it('maps a live paid App Store period, taking the expiry from the active entitlement', () => {
    const expires = T0 + 9 * DAY;
    expect(
      entitlementFromRevenueCat(
        customer([{ entitlement_id: NETT_ID, expires_at: expires }]),
        list([subscription()]),
      ),
    ).toStrictEqual({
      active: true,
      periodType: 'normal',
      store: 'app_store',
      environment: 'production',
      productId: 'nett.monthly',
      expiresAt: new Date(expires),
      willRenew: true,
      billingIssue: false,
    });
  });

  it('maps a trial, in the sandbox (TestFlight, App Review)', () => {
    const mapped = entitlementFromRevenueCat(
      customer([{ entitlement_id: NETT_ID, expires_at: T0 + 14 * DAY }]),
      list([subscription({ status: 'trialing', environment: 'sandbox' })]),
    );
    expect(mapped).toMatchObject({ active: true, periodType: 'trial', environment: 'sandbox' });
  });

  it('keeps access in the grace period, with the grace expiry and a billing issue', () => {
    const graceEnds = T0 + 3 * DAY;
    const mapped = entitlementFromRevenueCat(
      customer([{ entitlement_id: NETT_ID, expires_at: graceEnds }]),
      list([
        subscription({ status: 'in_grace_period', current_period_ends_at: T0 - DAY, ends_at: T0 - DAY }),
      ]),
    );
    expect(mapped).toMatchObject({ active: true, billingIssue: true, expiresAt: new Date(graceEnds) });
  });

  it('reports billing retry without access as inactive with a billing issue', () => {
    const mapped = entitlementFromRevenueCat(
      customer([]),
      list([
        subscription({
          status: 'in_billing_retry',
          gives_access: false,
          current_period_ends_at: T0 - DAY,
          ends_at: T0 - DAY,
        }),
      ]),
    );
    expect(mapped).toMatchObject({ active: false, billingIssue: true, expiresAt: new Date(T0 - DAY) });
  });

  it('reports an expired subscription as inactive with its last expiry', () => {
    const mapped = entitlementFromRevenueCat(
      customer([]),
      list([
        subscription({
          status: 'expired',
          gives_access: false,
          auto_renewal_status: 'will_not_renew',
          current_period_ends_at: T0 - 2 * DAY,
          ends_at: T0 - 2 * DAY,
        }),
      ]),
    );
    expect(mapped).toStrictEqual({
      active: false,
      periodType: 'normal',
      store: 'app_store',
      environment: 'production',
      productId: 'nett.monthly',
      expiresAt: new Date(T0 - 2 * DAY),
      willRenew: false,
      billingIssue: false,
    });
  });

  it('knows nothing when no subscription carries the entitlement', () => {
    const other = subscription({
      entitlements: list([{ object: 'entitlement', id: 'entlother', lookup_key: 'other' }]),
    });
    expect(
      entitlementFromRevenueCat(customer([{ entitlement_id: 'entlother', expires_at: null }]), list([other])),
    ).toBeNull();
    expect(entitlementFromRevenueCat(customer([]), list([]))).toBeNull();
  });

  it('prefers the subscription that gives access, then the latest end', () => {
    const old = subscription(
      {
        status: 'expired',
        gives_access: false,
        current_period_ends_at: T0 - 40 * DAY,
        ends_at: T0 - 40 * DAY,
      },
      'nett.monthly.old',
    );
    const live = subscription({ store: 'play_store' }, 'nett.monthly.new');
    const mapped = entitlementFromRevenueCat(
      customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
      list([old, live]),
    );
    expect(mapped).toMatchObject({ productId: 'nett.monthly.new', store: 'play_store' });
    const lapsedA = subscription({ status: 'expired', gives_access: false, ends_at: T0 - 9 * DAY }, 'a');
    const lapsedB = subscription({ status: 'expired', gives_access: false, ends_at: T0 - DAY }, 'b');
    expect(entitlementFromRevenueCat(customer([]), list([lapsedA, lapsedB]))).toMatchObject({
      productId: 'b',
      expiresAt: new Date(T0 - DAY),
    });
  });

  it('keeps the store’s product id, never RevenueCat’s own (`prod…`)', () => {
    const mapped = entitlementFromRevenueCat(
      customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
      list([subscription({}, 'com.example.nett.monthly')]),
    );
    expect(mapped?.productId).toBe('com.example.nett.monthly');
  });

  it.each([
    [
      'the entitlement lists no products',
      { entitlements: list([{ object: 'entitlement', id: NETT_ID, lookup_key: ENTITLEMENT }]) },
    ],
    ['no listed product is the subscription’s', { product_id: 'prod9other' }],
    ['the subscription names no product (promotional)', { product_id: null }],
  ])('keeps no product id when %s', (_what, over) => {
    expect(
      entitlementFromRevenueCat(
        customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
        list([subscription(over)]),
      )?.productId,
    ).toBeNull();
  });

  it('treats an entitlement with no expiry (null) as not ending', () => {
    const mapped = entitlementFromRevenueCat(
      customer([{ entitlement_id: NETT_ID, expires_at: null }]),
      list([
        subscription({ store: 'promotional', product_id: null, current_period_ends_at: null, ends_at: null }),
      ]),
    );
    expect(mapped).toMatchObject({ active: true, store: 'promotional', productId: null, expiresAt: null });
  });

  it.each([
    ['will_renew', true],
    ['will_change_product', true],
    ['requires_price_increase_consent', true],
    ['has_already_renewed', true],
    ['will_not_renew', false],
    ['will_pause', false],
    ['something_new', false],
  ])('maps auto_renewal_status %s to willRenew %s', (value, willRenew) => {
    const mapped = entitlementFromRevenueCat(
      customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
      list([subscription({ auto_renewal_status: value })]),
    );
    expect(mapped?.willRenew).toBe(willRenew);
  });

  it.each([
    ['app_store', 'app_store'],
    ['mac_app_store', 'app_store'],
    ['play_store', 'play_store'],
    ['promotional', 'promotional'],
    ['stripe', 'other'],
    ['rc_billing', 'other'],
    ['something_new', 'other'],
  ])('maps store %s to %s', (store, mapped) => {
    expect(
      entitlementFromRevenueCat(
        customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
        list([subscription({ store })]),
      )?.store,
    ).toBe(mapped);
  });

  it.each([
    ['production', 'production'],
    ['sandbox', 'sandbox'],
    ['something_new', 'sandbox'],
  ])('maps environment %s to %s (never counting an unknown one as revenue)', (environment, mapped) => {
    expect(
      entitlementFromRevenueCat(
        customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
        list([subscription({ environment })]),
      )?.environment,
    ).toBe(mapped);
  });

  it.each([
    ['empty', ''],
    ['too long', 'p'.repeat(256)],
    ['a control character', 'sample\u0000monthly'],
    ['not a string', 42],
  ])('keeps no store product id that is %s', (_what, storeIdentifier) => {
    expect(
      entitlementFromRevenueCat(
        customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]),
        list([subscription({}, storeIdentifier)]),
      )?.productId,
    ).toBeNull();
  });

  it.each([
    ['a customer that is not an object', null, list([])],
    ['active entitlements without items', { active_entitlements: {} }, list([])],
    ['subscriptions without items', customer([]), { object: 'list' }],
    ['a subscription that is not an object', customer([]), list(['sub'])],
    [
      'an expiry that is not a number',
      customer([{ entitlement_id: NETT_ID, expires_at: 'soon' }]),
      list([subscription()]),
    ],
    ['gives_access that is not a boolean', customer([]), list([subscription({ gives_access: 'yes' })])],
  ])('refuses %s as an invalid response', (_what, c, s) => {
    expect(() => entitlementFromRevenueCat(c, s)).toThrow(RevenueCatError);
  });

  it('ignores fields it does not know (RevenueCat adds them without a version bump)', () => {
    const mapped = entitlementFromRevenueCat(
      { ...customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }]), brand_new: { x: 1 } },
      list([{ ...subscription(), another_new_field: true }]),
    );
    expect(mapped).toMatchObject({ active: true });
  });
});

describe('revenueCatPort: reading a customer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for the customer, then its subscriptions, with the secret key, ids encoded', async () => {
    const { fetch, sent } = scripted(
      ok(customer([{ entitlement_id: NETT_ID, expires_at: T0 + DAY }])),
      ok(list([subscription()])),
    );
    await expect(port(fetch).getCustomerAccess(USER)).resolves.toMatchObject({ active: true });
    expect(sent).toStrictEqual([
      {
        method: 'GET',
        url: `${REVENUECAT_API}/projects/proj1a2b3c4d/customers/${USER}`,
        auth: 'Bearer sk_sample_not_a_real_key',
      },
      {
        method: 'GET',
        url: `${REVENUECAT_API}/projects/proj1a2b3c4d/customers/${USER}/subscriptions?limit=100`,
        auth: 'Bearer sk_sample_not_a_real_key',
      },
    ]);
  });

  it('knows nothing about a customer RevenueCat says is missing, without asking for subscriptions', async () => {
    const { fetch, sent } = scripted(missing());
    await expect(port(fetch).getCustomerAccess(USER)).resolves.toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('takes resource_missing without a param as the customer missing too', async () => {
    const { fetch } = scripted(missing({ param: undefined }));
    await expect(port(fetch).getCustomerAccess(USER)).resolves.toBeNull();
  });

  it.each([
    ['another error type', () => Response.json({ type: 'invalid_request' }, { status: 404 })],
    [
      'a missing project, not the customer',
      () => Response.json({ type: 'resource_missing', param: 'project_id' }, { status: 404 }),
    ],
    ['no type at all', () => Response.json({ message: 'Not found' }, { status: 404 })],
    ['an empty body', () => new Response('', { status: 404 })],
  ])('reads a 404 with %s as http_404, retryable, never as no customer', async (_what, answer) => {
    const { fetch } = scripted(answer());
    await expect(port(fetch).getCustomerAccess(USER)).rejects.toMatchObject({
      failure: 'http',
      status: 404,
      code: 'http_404',
    });
  });

  it('reads a 404 for the subscriptions after the customer answered as retryable, never as no customer', async () => {
    const { fetch } = scripted(ok(customer([])), missing());
    await expect(port(fetch).getCustomerAccess(USER)).rejects.toMatchObject({ code: 'http_404' });
  });

  it('uses a configured base URL and project, and refuses a project id that is not one', async () => {
    const { fetch, sent } = scripted(missing());
    await revenueCatPort({
      secretKey: 'sk_sample',
      projectId: 'projB',
      baseUrl: 'https://rc.example.test/v2/',
      fetch,
    }).getCustomerAccess(USER);
    expect(sent[0]?.url).toBe(`https://rc.example.test/v2/projects/projB/customers/${USER}`);
    expect(() => revenueCatPort({ secretKey: 'sk_sample', projectId: '../x', fetch })).toThrow(RangeError);
    expect(() => revenueCatPort({ secretKey: '', projectId: 'projB', fetch })).toThrow(RangeError);
  });

  it.each([
    ['uppercase', USER.toUpperCase()],
    ['anonymous', '$RCAnonymousID:abc'],
    ['a path', `${USER}/../../x`],
    ['empty', ''],
  ])('refuses an app user id that is %s before calling out', async (_what, id) => {
    const { fetch } = scripted();
    await expect(port(fetch).getCustomerAccess(id)).rejects.toThrow(RangeError);
    await expect(port(fetch).deleteCustomer(id)).rejects.toThrow(RangeError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports rate limiting with the wait RevenueCat asks for', async () => {
    const { fetch } = scripted(
      status(429, { 'retry-after': '7' }, { type: 'rate_limit_error', backoff_ms: 7000 }),
    );
    const error = await caught(port(fetch).getCustomerAccess(USER));
    expect(error).toBeInstanceOf(RevenueCatError);
    expect(error).toMatchObject({
      failure: 'rate_limited',
      status: 429,
      retryAfterMs: 7000,
      code: 'rate_limited',
    });
  });

  it('takes backoff_ms when there is no Retry-After header', async () => {
    const { fetch } = scripted(status(429, {}, { type: 'rate_limit_error', backoff_ms: 1500 }));
    await expect(port(fetch).getCustomerAccess(USER)).rejects.toMatchObject({ retryAfterMs: 1500 });
  });

  it.each([401, 403, 500, 502, 503])(
    'reports HTTP %i as an http failure with its status, never the body',
    async (code) => {
      const { fetch } = scripted(status(code, {}, { message: 'secret detail sk_live_should_not_leak' }));
      const error = await caught(port(fetch).getCustomerAccess(USER));
      expect(error).toMatchObject({ failure: 'http', status: code, code: `http_${code}` });
      expect(JSON.stringify(error)).not.toContain('secret detail');
      expect(messageOf(error)).not.toContain('secret detail');
    },
  );

  it('reports a network failure as unreachable', async () => {
    const { fetch } = scripted(new TypeError('fetch failed'));
    await expect(port(fetch).getCustomerAccess(USER)).rejects.toMatchObject({ failure: 'unreachable' });
  });

  it('reports a body that is not JSON as an invalid response', async () => {
    const { fetch } = scripted(new Response('<html>', { status: 200 }));
    await expect(port(fetch).getCustomerAccess(USER)).rejects.toMatchObject({ failure: 'invalid_response' });
  });

  it('gives up after the timeout, cancelling the request', async () => {
    vi.useFakeTimers();
    const seen: { signal?: AbortSignal } = {};
    const pending = caught(port(hangingFetch(seen), { timeoutMs: 500 }).getCustomerAccess(USER));
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toMatchObject({ failure: 'timeout', code: 'timeout' });
    expect(seen.signal?.aborted).toBe(true);
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const pending = caught(port(hangingFetch()).getCustomerAccess(USER, { signal: controller.signal }));
    controller.abort(new Error('caller gave up'));
    await expect(pending).resolves.toMatchObject({ failure: 'aborted', code: 'aborted' });
  });
});

describe('revenueCatPort: deleting a customer', () => {
  it('deletes once, with the secret key', async () => {
    const { fetch, sent } = scripted(ok({ object: 'customer', id: USER, deleted_at: T0 }));
    await expect(port(fetch).deleteCustomer(USER)).resolves.toBe('deleted');
    expect(sent).toStrictEqual([
      {
        method: 'DELETE',
        url: `${REVENUECAT_API}/projects/proj1a2b3c4d/customers/${USER}`,
        auth: 'Bearer sk_sample_not_a_real_key',
      },
    ]);
  });

  it('counts a customer RevenueCat says is missing as done (absent)', async () => {
    const { fetch } = scripted(missing());
    await expect(port(fetch).deleteCustomer(USER)).resolves.toBe('absent');
  });

  it('never counts another 404 as done: the follow-up stays and is retried', async () => {
    const { fetch } = scripted(status(404, {}, { type: 'invalid_request' }));
    await expect(port(fetch).deleteCustomer(USER)).rejects.toMatchObject({ code: 'http_404' });
  });

  it('never retries a failed delete itself: one request, one failure', async () => {
    const { fetch } = scripted(status(503), ok({}));
    await expect(port(fetch).deleteCustomer(USER)).rejects.toMatchObject({ failure: 'http', status: 503 });
    expect(fetch.mock.calls.map(([input]) => urlOf(input))).toStrictEqual([
      `${REVENUECAT_API}/projects/proj1a2b3c4d/customers/${USER}`,
    ]);
  });

  it('reports rate limiting on a delete', async () => {
    const { fetch } = scripted(status(429, { 'retry-after': '30' }));
    await expect(port(fetch).deleteCustomer(USER)).rejects.toMatchObject({
      failure: 'rate_limited',
      retryAfterMs: 30_000,
    });
  });
});
