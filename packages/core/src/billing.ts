/**
 * Who may use Nett right now (docs/billing.md §4, D-152..D-155, D-173): one pure rule from the
 * person's `nett.entitlements` row, whether they are the demo workspace, and the time. The server
 * reads the row; the web, the iPhone app's API and MCP all decide through this one function.
 *
 * Code never states a price, a trial length or a currency: those live in App Store Connect.
 */

/** The one entitlement Nett sells today (RevenueCat's lookup key, and the row's `entitlement`). */
export const ENTITLEMENT = 'nett';

export const ACCESS_STATES = ['demo', 'trial', 'active', 'grace', 'lapsed', 'none'] as const;
/**
 * - demo: the demo workspace, whatever the row says;
 * - trial: active, in the free trial;
 * - active: active, any other period;
 * - grace: active with a billing issue (the store is still retrying, access continues);
 * - lapsed: had the entitlement, not active now (expired, refunded, transferred away);
 * - none: never had it.
 */
export type AccessState = (typeof ACCESS_STATES)[number];

export const PERIOD_TYPES = ['trial', 'intro', 'normal', 'prepaid'] as const;
export type PeriodType = (typeof PERIOD_TYPES)[number];

/** Where the purchase was made. `promotional` is access granted in RevenueCat, not bought. */
export const BILLING_STORES = ['app_store', 'play_store', 'promotional', 'other'] as const;
export type BillingStore = (typeof BILLING_STORES)[number];

/** Sandbox purchases count (D-153); the environment is kept so revenue numbers can leave them out. */
export const BILLING_ENVIRONMENTS = ['production', 'sandbox'] as const;
export type BillingEnvironment = (typeof BILLING_ENVIRONMENTS)[number];

/** A person's `nett.entitlements` row for {@link ENTITLEMENT}, as the server reads it. */
export interface EntitlementRow {
  /** RevenueCat said the entitlement is active when the server last read it. */
  active: boolean;
  periodType: PeriodType;
  store: BillingStore;
  environment: BillingEnvironment;
  /** The store product, for support only. */
  productId: string | null;
  /** When access ends as RevenueCat reports it, grace period included. Null: it does not end. */
  expiresAt: Date | null;
  /** False once the person has turned renewal off. */
  willRenew: boolean;
  /** When Nett first saw the store report a failed renewal, else null. */
  billingIssueAt: Date | null;
  /** When the server last read RevenueCat for this person. Never part of the decision. */
  refreshedAt: Date;
}

/**
 * What RevenueCat answers for a person's {@link ENTITLEMENT}: the row's fields as of one read, with
 * the billing issue as a flag (the server keeps when it first saw it). The server replaces the row
 * from this as a whole (D-152).
 */
export type StoreEntitlement = Omit<EntitlementRow, 'billingIssueAt' | 'refreshedAt'> & {
  /** The store reported a failed renewal it is still retrying. */
  billingIssue: boolean;
};

/** The decision, and what a client may show about it. Never a price. */
export interface Access {
  state: AccessState;
  hasAccess: boolean;
  /** When access ends (grace included); null for none, demo, or an entitlement that does not end. */
  expiresAt: Date | null;
  /** Null without a row and in the demo. */
  willRenew: boolean | null;
  store: BillingStore | null;
  environment: BillingEnvironment | null;
}

const WITH_ACCESS: ReadonlySet<AccessState> = new Set(['demo', 'trial', 'active', 'grace']);

function noSubscription(state: 'demo' | 'none'): Access {
  return {
    state,
    hasAccess: WITH_ACCESS.has(state),
    expiresAt: null,
    willRenew: null,
    store: null,
    environment: null,
  };
}

/**
 * "Active" means RevenueCat said active and `expiresAt` is null or after `now` (strictly: access
 * lasts until expiry, not through it). A row whose expiry has passed is lapsed even before the
 * expiry webhook lands. Only `expiresAt` and `now` decide time: `refreshedAt` never does, so a
 * server clock ahead of or behind the row's writer cannot stretch or cut access.
 */
function isLive(row: EntitlementRow, now: Date): boolean {
  return row.active && (row.expiresAt === null || row.expiresAt.getTime() > now.getTime());
}

function liveState(row: EntitlementRow): 'trial' | 'active' | 'grace' {
  if (row.billingIssueAt !== null) return 'grace';
  return row.periodType === 'trial' ? 'trial' : 'active';
}

/** Who may use Nett right now: docs/billing.md §4, in that table's order. Pure. */
export function accessFrom(row: EntitlementRow | null, at: { isDemo: boolean; now: Date }): Access {
  if (at.isDemo) return noSubscription('demo');
  if (row === null) return noSubscription('none');
  const state = isLive(row, at.now) ? liveState(row) : 'lapsed';
  return {
    state,
    hasAccess: WITH_ACCESS.has(state),
    expiresAt: row.expiresAt,
    willRenew: row.willRenew,
    store: row.store,
    environment: row.environment,
  };
}

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * A RevenueCat app user id Nett uses: the Supabase user id, a lowercase UUID (billing.md §2). Swift's
 * `uuidString` is uppercase and RevenueCat ids are case-sensitive, so an uppercase id is a different
 * customer and is refused, as is an anonymous id and the nil UUID (no user has it).
 */
export function isAppUserId(value: unknown): value is string {
  return typeof value === 'string' && LOWERCASE_UUID.test(value) && value !== NIL_UUID;
}
