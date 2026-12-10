/**
 * RevenueCat, as Nett's server reads it (docs/billing.md §5 step 5, §6; D-152): a port with two
 * calls, and a fetch adapter for RevenueCat's REST API v2. Every RevenueCat call Nett makes runs in
 * the Supabase functions, where the secret key lives (D-180); tests pass a fake.
 *
 * API facts this relies on (revenuecat.com/docs/api-v2, Customer and Subscription, read 10 Dec 2026):
 * - GET    /projects/{project}/customers/{id}                 customers:read; 404 when unknown.
 *          `active_entitlements.items[]`: { entitlement_id, expires_at (ms or null) }.
 * - GET    /projects/{project}/customers/{id}/subscriptions   subscriptions:read; `items[]` with
 *          status, gives_access, current_period_ends_at, ends_at, auto_renewal_status,
 *          environment, store, product_id, entitlements.items[] { id, lookup_key }.
 * - DELETE /projects/{project}/customers/{id}                 customers:read_write; 200 queued,
 *          404 when unknown. It does not cancel an App Store subscription.
 * - 429 carries Retry-After (seconds) and `backoff_ms`.
 * New fields and values can appear without a version bump: unknown ones are ignored or mapped to a
 * safe value, never refused.
 *
 * The adapter never logs, never keeps a body, never retries (a failed call is the caller's to
 * retry: the webhook's 503, the hourly jobs' backoff), and gives up after a bounded time.
 */
import { ENTITLEMENT, isAppUserId } from '@nett/core/billing.ts';
import type { BillingEnvironment, BillingStore, StoreEntitlement } from '@nett/core/billing.ts';
import { withinTime } from '../deadline.ts';
import { field, isJsonObject } from '../platform/json.ts';
import type { JsonObject } from '../platform/json.ts';

export const REVENUECAT_API = 'https://api.revenuecat.com/v2';

/** Long enough for RevenueCat's usual answer, short enough to leave the webhook's 60 s to spare. */
export const REVENUECAT_TIMEOUT_MS = 8000;

/** RevenueCat's subscriptions page size limit: a person has a handful at most. */
const SUBSCRIPTIONS_PAGE = 100;

export interface CallOptions {
  /** Stops the call (the caller's own deadline). */
  signal?: AbortSignal;
}

export interface RevenueCatPort {
  /**
   * The person's `nett` entitlement as RevenueCat knows it now, or null when it knows none (no
   * customer, or no subscription carries it). Throws RevenueCatError when it cannot tell, and
   * RangeError for an id that is not a lowercase UUID (nothing is sent then).
   */
  getCustomerAccess: (appUserId: string, opts?: CallOptions) => Promise<StoreEntitlement | null>;
  /**
   * Asks RevenueCat to delete the customer: 'deleted', or 'absent' when it has none (also done).
   * One request, never retried here. Same refusals as getCustomerAccess.
   */
  deleteCustomer: (appUserId: string, opts?: CallOptions) => Promise<'deleted' | 'absent'>;
}

export type RevenueCatFailure =
  | 'timeout'
  | 'aborted'
  | 'unreachable'
  | 'rate_limited'
  | 'http'
  | 'invalid_response';

/** RevenueCat could not answer usefully. Carries a status and a wait, never a body. */
export class RevenueCatError extends Error {
  override name = 'RevenueCatError';
  readonly failure: RevenueCatFailure;
  readonly status: number | null;
  /** How long RevenueCat asked to wait (429), in ms. */
  readonly retryAfterMs: number | null;

  constructor(failure: RevenueCatFailure, opts: { status?: number; retryAfterMs?: number | null } = {}) {
    super(`RevenueCat: ${failure}${opts.status === undefined ? '' : ` (${opts.status})`}`);
    this.failure = failure;
    this.status = opts.status ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }

  /** A short code for job records and logs: `http_503`, `timeout`, … */
  get code(): string {
    return this.failure === 'http' && this.status !== null ? `http_${this.status}` : this.failure;
  }
}

/**
 * Whether the call was stopped by its caller's own signal (a job's budget, a request whose client
 * went away): not RevenueCat failing, so never counted as a read error or a failed try.
 */
export function isAborted(error: unknown): boolean {
  return error instanceof RevenueCatError && error.failure === 'aborted';
}

export interface RevenueCatConfig {
  /** A v2 secret key (`sk_…`) that may read customers and subscriptions and delete customers. */
  secretKey: string;
  projectId: string;
  /** Default REVENUECAT_API. */
  baseUrl?: string;
  /** Per request. Default REVENUECAT_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Default globalThis.fetch. */
  fetch?: typeof fetch;
}

// ---------------------------------------------------------------------------------------------
// Mapping RevenueCat's answer onto the row (pure).

function invalid(): RevenueCatError {
  return new RevenueCatError('invalid_response');
}

/** `items` of a list object, each an object. */
function items(list: unknown): JsonObject[] {
  if (!isJsonObject(list)) throw invalid();
  const raw = field(list, 'items');
  if (!Array.isArray(raw)) throw invalid();
  return raw.map((item: unknown) => {
    if (!isJsonObject(item)) throw invalid();
    return item;
  });
}

/** A millisecond timestamp, or null; anything else is an invalid response. */
function msOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid();
  return value;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw invalid();
  return value;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

const STORES: Readonly<Record<string, BillingStore>> = {
  app_store: 'app_store',
  // The same Apple billing and Manage Subscriptions as the iPhone's.
  mac_app_store: 'app_store',
  play_store: 'play_store',
  promotional: 'promotional',
};

/** Unknown values renew false: the UI never promises a renewal Nett cannot vouch for. */
const RENEWS: ReadonlySet<string> = new Set([
  'will_renew',
  'will_change_product',
  'requires_price_increase_consent',
  'has_already_renewed',
]);

/** The store is still retrying a failed renewal (with access in grace, without in billing retry). */
const BILLING_ISSUE: ReadonlySet<string> = new Set(['in_grace_period', 'in_billing_retry']);

// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/u;

function productId(value: unknown): string | null {
  const id = text(value);
  if (id === null || id.length === 0 || id.length > 255 || CONTROL.test(id)) return null;
  return id;
}

/** The objects of a list object's `items`, or none: for optional data, never a failed read. */
function looseItems(list: unknown): JsonObject[] {
  if (!isJsonObject(list)) return [];
  const raw = field(list, 'items');
  return Array.isArray(raw) ? raw.filter((item): item is JsonObject => isJsonObject(item)) : [];
}

/**
 * The store's product identifier (the App Store product id) of a subscription. v2's `product_id`
 * is RevenueCat's own id (`prod…`); the store's rides on that product inside the subscription's
 * entitlements (`entitlements.items[].products.items[]`, `store_identifier`). Null when the answer
 * does not carry it.
 */
function storeProductId(subscription: JsonObject): string | null {
  const id = text(field(subscription, 'product_id'));
  if (id === null) return null;
  for (const entitlement of looseItems(field(subscription, 'entitlements'))) {
    const product = looseItems(field(entitlement, 'products')).find((p) => field(p, 'id') === id);
    if (product !== undefined) return productId(field(product, 'store_identifier'));
  }
  return null;
}

function environment(value: unknown): BillingEnvironment {
  // An environment Nett does not know never counts as revenue.
  return value === 'production' ? 'production' : 'sandbox';
}

interface NettSubscription {
  givesAccess: boolean;
  /** When this subscription's access ends or ended: ends_at, else current_period_ends_at; null: open. */
  endsAt: number | null;
  raw: JsonObject;
}

/** The ids of the `nett` entitlement on a subscription (RevenueCat's internal `entl…` ids). */
function nettEntitlementIds(subscription: JsonObject): string[] {
  const list = field(subscription, 'entitlements');
  if (list === undefined || list === null) return [];
  return items(list)
    .filter((e) => field(e, 'lookup_key') === ENTITLEMENT)
    .map((e) => text(field(e, 'id')))
    .filter((id): id is string => id !== null);
}

function endOf(subscription: JsonObject): number | null {
  return msOrNull(field(subscription, 'ends_at')) ?? msOrNull(field(subscription, 'current_period_ends_at'));
}

/** Access first, then the latest end (an open end is latest), then RevenueCat's order. */
function better(a: NettSubscription, b: NettSubscription): NettSubscription {
  if (a.givesAccess !== b.givesAccess) return a.givesAccess ? a : b;
  if (a.endsAt === null) return a;
  if (b.endsAt === null) return b;
  return b.endsAt > a.endsAt ? b : a;
}

/**
 * The row's fields from RevenueCat's customer and subscriptions answers, for the `nett` entitlement;
 * null when no subscription carries it. Active and the expiry come from the customer's active
 * entitlement (grace included); the rest from the best subscription carrying it. Pure; throws
 * RevenueCatError('invalid_response') for a shape it cannot read.
 */
export function entitlementFromRevenueCat(
  customer: unknown,
  subscriptions: unknown,
): StoreEntitlement | null {
  if (!isJsonObject(customer)) throw invalid();
  const active = items(field(customer, 'active_entitlements'));
  const ids = new Set<string>();
  const candidates: NettSubscription[] = [];
  for (const subscription of items(subscriptions)) {
    const carried = nettEntitlementIds(subscription);
    if (carried.length === 0) continue;
    for (const id of carried) ids.add(id);
    candidates.push({
      givesAccess: bool(field(subscription, 'gives_access')),
      endsAt: endOf(subscription),
      raw: subscription,
    });
  }
  const [first, ...rest] = candidates;
  if (first === undefined) return null;
  let chosen = first;
  for (const candidate of rest) chosen = better(chosen, candidate);
  const best = chosen.raw;
  const live = active.find((e) => ids.has(String(field(e, 'entitlement_id'))));
  const status = text(field(best, 'status')) ?? '';
  return {
    active: live !== undefined,
    periodType: status === 'trialing' ? 'trial' : 'normal',
    store: STORES[text(field(best, 'store')) ?? ''] ?? 'other',
    environment: environment(field(best, 'environment')),
    productId: storeProductId(best),
    expiresAt: datetime(live === undefined ? endOf(best) : msOrNull(field(live, 'expires_at'))),
    willRenew: RENEWS.has(text(field(best, 'auto_renewal_status')) ?? ''),
    billingIssue: BILLING_ISSUE.has(status),
  };
}

function datetime(ms: number | null): Date | null {
  return ms === null ? null : new Date(ms);
}

// ---------------------------------------------------------------------------------------------
// The fetch adapter.

const PROJECT_ID = /^[A-Za-z0-9_-]{1,40}$/u;

function requireAppUserId(appUserId: string): string {
  if (!isAppUserId(appUserId)) throw new RangeError('RevenueCat: the app user id must be a lowercase UUID');
  return appUserId;
}

/** The wait a 429 asks for: Retry-After (seconds), else the body's backoff_ms. */
async function retryAfterMs(response: Response): Promise<number | null> {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  try {
    const body: unknown = await response.json();
    const backoff = isJsonObject(body) ? field(body, 'backoff_ms') : null;
    return typeof backoff === 'number' && Number.isFinite(backoff) && backoff > 0 ? backoff : null;
  } catch {
    return null;
  }
}

/** A failed answer as an error, its body read only for a 429's wait and otherwise dropped. */
async function failureOf(response: Response): Promise<RevenueCatError> {
  if (response.status === 429) {
    return new RevenueCatError('rate_limited', { status: 429, retryAfterMs: await retryAfterMs(response) });
  }
  await response.body?.cancel().catch(() => null);
  return new RevenueCatError('http', { status: response.status });
}

/**
 * Whether a 404 is RevenueCat saying the customer does not exist: its v2 error body with `type:
 * "resource_missing"`, naming `customer_id` or nothing (revenuecat.com/docs/api-v2, Errors, read
 * 10 Dec 2026). Anything else (another type, another param such as a project, no body) is not
 * proof the customer is gone: it must never lapse a row or finish a deletion.
 */
async function isMissingCustomer(response: Response): Promise<boolean> {
  try {
    const body: unknown = await response.json();
    if (!isJsonObject(body) || field(body, 'type') !== 'resource_missing') return false;
    const param = field(body, 'param');
    return param === undefined || param === null || param === 'customer_id';
  } catch {
    return false;
  }
}

async function jsonOf(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    throw invalid();
  }
}

export function revenueCatPort(config: RevenueCatConfig): RevenueCatPort {
  if (config.secretKey.trim() === '') throw new RangeError('RevenueCat: the secret key is empty');
  if (!PROJECT_ID.test(config.projectId)) throw new RangeError('RevenueCat: the project id is not one');
  const base = `${(config.baseUrl ?? REVENUECAT_API).replace(/\/+$/u, '')}/projects/${encodeURIComponent(config.projectId)}`;
  const timeoutMs = config.timeoutMs ?? REVENUECAT_TIMEOUT_MS;
  const doFetch = config.fetch ?? globalThis.fetch;
  const headers = { authorization: `Bearer ${config.secretKey}`, accept: 'application/json' };

  /** One request within the timeout, whatever it answers. */
  async function send(method: 'GET' | 'DELETE', path: string, opts: CallOptions): Promise<Response> {
    return withinTime(
      async (deadline) => {
        const signal = opts.signal === undefined ? deadline : AbortSignal.any([deadline, opts.signal]);
        try {
          return await doFetch(`${base}${path}`, { method, headers, signal });
        } catch {
          if (deadline.aborted) throw new RevenueCatError('timeout');
          if (opts.signal?.aborted === true) throw new RevenueCatError('aborted');
          throw new RevenueCatError('unreachable');
        }
      },
      timeoutMs,
      () => new RevenueCatError('timeout'),
    );
  }

  /** A successful answer; every failure, any 404 included, throws. */
  async function answered(method: 'GET' | 'DELETE', path: string, opts: CallOptions): Promise<Response> {
    const response = await send(method, path, opts);
    if (!response.ok) throw await failureOf(response);
    return response;
  }

  /** A successful answer, or null when RevenueCat says the customer is missing; anything else throws. */
  async function answeredOrMissing(
    method: 'GET' | 'DELETE',
    path: string,
    opts: CallOptions,
  ): Promise<Response | null> {
    const response = await send(method, path, opts);
    if (response.status !== 404) {
      if (!response.ok) throw await failureOf(response);
      return response;
    }
    if (await isMissingCustomer(response)) return null;
    throw new RevenueCatError('http', { status: 404 });
  }

  return {
    async getCustomerAccess(appUserId, opts = {}) {
      const id = encodeURIComponent(requireAppUserId(appUserId));
      const customer = await answeredOrMissing('GET', `/customers/${id}`, opts);
      if (customer === null) return null;
      const customerBody = await jsonOf(customer);
      // The customer just answered: a 404 here is not proof it is gone, so it is retried.
      const subscriptions = await answered(
        'GET',
        `/customers/${id}/subscriptions?limit=${SUBSCRIPTIONS_PAGE}`,
        opts,
      );
      return entitlementFromRevenueCat(customerBody, await jsonOf(subscriptions));
    },

    async deleteCustomer(appUserId, opts = {}) {
      const id = encodeURIComponent(requireAppUserId(appUserId));
      const response = await answeredOrMissing('DELETE', `/customers/${id}`, opts);
      if (response === null) return 'absent';
      await response.body?.cancel().catch(() => null);
      return 'deleted';
    },
  };
}
