/**
 * Billing's use-cases (docs/billing.md, D-152..D-155, D-173): who may use Nett, the one check that
 * refuses everything else, reading RevenueCat again on request, and the webhook's work.
 *
 * - getAccess / requireAccess read the person's row through withUser and decide with @nett/core
 *   billing.ts accessFrom. requireAccess never calls RevenueCat.
 * - refreshFromStore and applyWebhook call RevenueCat outside any transaction (a network call never
 *   holds one open, ARCHITECTURE.md §7.3) and replace the row on the system path (system.ts).
 *
 * A refusal for lack of a subscription is `permission_denied` carrying `refusal:
 * 'subscription_required'` (D-163): every adapter that knows billing says `subscription_required`
 * (MCP's `Error (subscription_required): …`, the app API's 402 with its slice), and one that does
 * not yet still refuses, as a plain denial.
 *
 * Enforcement (NETT_BILLING_ENFORCE=on) is wired into MCP's call path and its AI ports only.
 * TODO(owner): the app API slice wires requireAccess into every route (402 `subscription_required`,
 * with its NettKit contract case), GET/POST /v1/subscription, and aiPortsUnderBilling in the `app`
 * function; the web slice wires its Server Actions, route handlers and page data, and the cron
 * tick's category jobs' AI ports (apps/web/src/env.ts).
 */
import { ENTITLEMENT, accessFrom, isAppUserId } from '@nett/core/billing.ts';
import type {
  Access,
  BillingEnvironment,
  BillingStore,
  EntitlementRow,
  PeriodType,
  StoreEntitlement,
} from '@nett/core/billing.ts';
import type {
  AlwaysOpenCall,
  AccessCall,
  SubscriptionView,
  WebhookEvent,
  WebhookOutcome,
} from './contracts-billing.ts';
import type { AiPorts } from './contracts-ai-model.ts';
import { audit, one, withUser } from './db.ts';
import type { Actor, Ctx, Sql } from './db.ts';
import { NettError } from './errors.ts';
import { RevenueCatError } from './billing/revenuecat.ts';
import type { RevenueCatPort } from './billing/revenuecat.ts';
import {
  beginBillingEvent,
  billingSubjects,
  finishBillingEvent,
  forgetBillingEvent,
  recordBillingReadError,
  writeEntitlement,
} from './system.ts';

// ---------------------------------------------------------------------------------------------
// Access.

/** The always-open calls as data (D-173), one entry per AlwaysOpenCall: the compiler checks it. */
const ALWAYS_OPEN: Readonly<Record<AlwaysOpenCall, true>> = {
  'profile.read': true,
  'subscription.read': true,
  'subscription.refresh': true,
  'news.consent': true,
  'onboarding.save': true,
  'auth.apple_code': true,
  'profile.update': true,
  devices: true,
  'shortcut.setup': true,
  push_tokens: true,
  export: true,
  sign_out: true,
  'account.delete': true,
};

/** Every call that stays open whatever the subscription's state, for adapters and their tests. */
export const ALWAYS_OPEN_CALLS: readonly AlwaysOpenCall[] = Object.freeze(
  Object.keys(ALWAYS_OPEN).filter((call): call is AlwaysOpenCall => call in ALWAYS_OPEN),
);

export function isAlwaysOpen(call: AccessCall): call is AlwaysOpenCall {
  return call !== 'workspace' && ALWAYS_OPEN[call];
}

/** The refusal's words, for people and agents. Draft wording; never a price. */
export const SUBSCRIPTION_REQUIRED_MESSAGE =
  'Your Nett subscription isn’t active. Subscribe or restore it in the Nett iPhone app, then try again.';

/** The refusal requireAccess throws (D-163): `permission_denied` with `refusal: 'subscription_required'`. */
export function subscriptionRequired(): NettError {
  return new NettError('permission_denied', SUBSCRIPTION_REQUIRED_MESSAGE, {
    refusal: 'subscription_required',
  });
}

/** Whether an error is requireAccess's refusal. */
export function isSubscriptionRequired(error: unknown): boolean {
  return (
    error instanceof NettError &&
    error.code === 'permission_denied' &&
    error.detail?.refusal === 'subscription_required'
  );
}

interface AccessRow {
  is_demo: boolean;
  active: boolean | null;
  period_type: PeriodType | null;
  store: BillingStore | null;
  environment: BillingEnvironment | null;
  product_id: string | null;
  expires_at: Date | null;
  will_renew: boolean | null;
  billing_issue_at: Date | null;
  refreshed_at: Date | null;
}

function entitlementRow(row: AccessRow): EntitlementRow | null {
  if (
    row.active === null ||
    row.period_type === null ||
    row.store === null ||
    row.environment === null ||
    row.will_renew === null ||
    row.refreshed_at === null
  ) {
    return null;
  }
  return {
    active: row.active,
    periodType: row.period_type,
    store: row.store,
    environment: row.environment,
    productId: row.product_id,
    expiresAt: row.expires_at,
    willRenew: row.will_renew,
    billingIssueAt: row.billing_issue_at,
    refreshedAt: row.refreshed_at,
  };
}

/** The person's access at ctx.now, from their row and the demo flag (one read, through RLS). */
export async function readAccess(ctx: Ctx): Promise<Access> {
  const row = one(
    await ctx.tx<AccessRow[]>`
      select p.is_demo, e.active, e.period_type, e.store, e.environment, e.product_id, e.expires_at,
             e.will_renew, e.billing_issue_at, e.refreshed_at
      from nett.profiles p
      left join nett.entitlements e on e.owner_id = p.owner_id and e.entitlement = ${ENTITLEMENT}
      where p.owner_id = ${ctx.userId}`,
    'profile',
  );
  return accessFrom(entitlementRow(row), { isDemo: row.is_demo, now: ctx.now });
}

/** The view every surface shows: the decision, with the expiry as ISO 8601. */
export function subscriptionView(access: Access): SubscriptionView {
  return {
    state: access.state,
    hasAccess: access.hasAccess,
    expiresAt: access.expiresAt === null ? null : access.expiresAt.toISOString(),
    willRenew: access.willRenew,
    store: access.store,
    environment: access.environment,
  };
}

/** The person's subscription view (billing.md §6). */
export async function getAccess(ctx: Ctx): Promise<SubscriptionView> {
  return subscriptionView(await readAccess(ctx));
}

/**
 * The one check (D-173): an always-open call passes without reading anything; any other call needs
 * access (demo, trial, active, grace), else `subscriptionRequired()`. Reads the row only, never
 * RevenueCat.
 */
export async function requireAccess(ctx: Ctx, call: AccessCall): Promise<void> {
  if (isAlwaysOpen(call)) return;
  const access = await readAccess(ctx);
  if (!access.hasAccess) throw subscriptionRequired();
}

/**
 * The runtime's model ports under billing (D-173): with enforcement on, the AI gate answers `off`
 * for a person without access, so a lapsed account costs nothing. Null stays null (no model).
 */
export function aiPortsUnderBilling(ports: AiPorts | null, enforced: boolean): AiPorts | null {
  if (ports === null || !enforced) return ports;
  return { ...ports, requireSubscription: true };
}

// ---------------------------------------------------------------------------------------------
// Reading RevenueCat on request (the iPhone app's refresh, after a purchase or a restore).

/** Refreshes per owner in any hour (billing.md §6). Refused ones do not count. */
export const REFRESHES_PER_HOUR = 10;

const HOUR_SECONDS = 3600;

/**
 * The audit row of a refresh: one per refresh that reached RevenueCat, or was refused. Spelled as
 * an `action:` literal so the web's activity-log test finds it and asks for its label.
 */
const REFRESH_AUDIT = { action: 'billing.refresh' } as const;
const REFRESH_ACTION = REFRESH_AUDIT.action;

function waitWords(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/**
 * At most REFRESHES_PER_HOUR refreshes that reached RevenueCat in the last hour, counted in the
 * activity log in database time (as Start over's limit is). Two refreshes sent at the same instant
 * can both pass the count before either is logged: the limit protects RevenueCat's budget, which a
 * handful over does not hurt. Refused as `rate_limited` with `detail.retryAfter` in seconds.
 */
async function assertRefreshAllowed(ctx: Ctx): Promise<void> {
  const rows = await ctx.tx<{ at: Date; retry: number }[]>`
    select at, ceil(extract(epoch from (at + interval '1 hour' - now())))::int as retry
    from nett.audit_log
    where owner_id = ${ctx.userId} and action = ${REFRESH_ACTION} and outcome <> 'denied'
      and at > now() - interval '1 hour'
    order by at`;
  if (rows.length < REFRESHES_PER_HOUR) return;
  const freeing = rows[rows.length - REFRESHES_PER_HOUR];
  const retryAfter = Math.min(HOUR_SECONDS, Math.max(1, freeing?.retry ?? HOUR_SECONDS));
  throw new NettError(
    'rate_limited',
    `Nett checked your subscription ${rows.length} times in the last hour. Try again in ${waitWords(retryAfter)}.`,
    { retryAfter },
  );
}

export interface RefreshOptions {
  now?: Date;
  /**
   * The time a RevenueCat read starts, stamped on the row it writes so an older read never
   * overwrites a newer one (D-164). Default the real clock; tests inject it.
   */
  clock?: () => Date;
  /** How long each database step waits for a connection. */
  acquireTimeoutMs?: number;
  /** Stops the RevenueCat read (the caller's own deadline). */
  signal?: AbortSignal;
}

/** Whether the refresh may go to RevenueCat: the demo never does, a limited one is refused. */
async function admitRefresh(sql: Sql, actor: Actor, opts: RefreshOptions): Promise<'demo' | 'go'> {
  try {
    return await withUser(
      sql,
      actor,
      async (ctx) => {
        await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${`nett.billing_refresh:${ctx.userId}`}, 0))`;
        const access = await readAccess(ctx);
        if (access.state === 'demo') return 'demo';
        await assertRefreshAllowed(ctx);
        return 'go';
      },
      { now: opts.now, acquireTimeoutMs: opts.acquireTimeoutMs },
    );
  } catch (error) {
    if (error instanceof NettError && error.code === 'rate_limited') {
      await audit(sql, actor, {
        action: REFRESH_ACTION,
        outcome: 'denied',
        detail: { error: 'rate_limited' },
      });
    }
    throw error;
  }
}

/** The refresh's RevenueCat read; a failure is counted, logged as the refresh's error, and thrown. */
async function refreshRead(
  sql: Sql,
  actor: Actor,
  port: RevenueCatPort,
  at: { now: Date; clock: () => Date; signal: AbortSignal | undefined },
): Promise<StoreRead> {
  try {
    return await readStore(port, actor.userId, at);
  } catch (error) {
    await recordBillingReadError(sql, at.now).catch(() => null);
    const code = error instanceof RevenueCatError ? error.code : 'error';
    await audit(sql, actor, { action: REFRESH_ACTION, outcome: 'error', detail: { error: code } }).catch(
      () => null,
    );
    throw error;
  }
}

/**
 * Reads RevenueCat for the actor now and replaces their row, then answers like getAccess (billing.md
 * §6). The demo workspace never reaches RevenueCat. Audited as `billing.refresh` (ok with whether the
 * row changed, error with RevenueCat's failure code, denied when limited). A RevenueCat failure is
 * counted for the admin panel and thrown as the RevenueCatError (the adapter answers "try again").
 */
export async function refreshFromStore(
  sql: Sql,
  actor: Actor,
  port: RevenueCatPort,
  opts: RefreshOptions = {},
): Promise<SubscriptionView> {
  const now = opts.now ?? new Date();
  const read = async () =>
    withUser(sql, actor, async (ctx) => getAccess(ctx), {
      now,
      readOnly: true,
      acquireTimeoutMs: opts.acquireTimeoutMs,
    });
  if ((await admitRefresh(sql, actor, { ...opts, now })) === 'demo') return read();
  const { answer, readAt } = await refreshRead(sql, actor, port, {
    now,
    clock: opts.clock ?? realClock,
    signal: opts.signal,
  });
  const changed = await writeEntitlement(sql, actor.userId, answer, readAt);
  await audit(sql, actor, { action: REFRESH_ACTION, outcome: 'ok', detail: { changed } });
  return read();
}

// ---------------------------------------------------------------------------------------------
// The webhook (billing.md §5 steps 3-7; steps 1-2 are the HTTP adapter's).

/** RevenueCat's answer for an owner, and when the read started (the row's `refreshed_at`). */
interface StoreRead {
  answer: StoreEntitlement | null;
  readAt: Date;
}

function realClock(): Date {
  return new Date();
}

/** One RevenueCat read for an owner, stamped with the time just before the call (D-164). */
async function readStore(
  port: RevenueCatPort,
  owner: string,
  at: { clock: () => Date; signal: AbortSignal | undefined },
): Promise<StoreRead> {
  const readAt = at.clock();
  return { answer: await port.getCustomerAccess(owner, { signal: at.signal }), readAt };
}

/** The actor of the audit row a webhook writes under the person it changed. */
function webhookActor(userId: string): Actor {
  return { type: 'system', userId, id: 'revenuecat', label: 'RevenueCat' };
}

/** A Postgres error code, if the value carries one. */
function sqlCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' ? code : null;
}

/** The owners an event names that are people Nett may write for: existing, not the demo. */
async function peopleNamed(
  sql: Sql,
  event: WebhookEvent,
): Promise<{ people: string[]; reason: 'not_a_person' | 'demo' }> {
  const ids = [...new Set(event.appUserIds.filter((id) => isAppUserId(id)))].slice(0, 20);
  const subjects = await billingSubjects(sql, ids);
  const people = subjects.filter((s) => !s.isDemo).map((s) => s.ownerId);
  return { people, reason: subjects.some((s) => s.isDemo) ? 'demo' : 'not_a_person' };
}

/**
 * Replaces each person's row from RevenueCat's answer, stamped with when it was read. A person whose
 * account went in the meantime (23503) or who became the demo (42501) is skipped. The owners
 * written, and those whose row changed (an older read than the row's changes nothing).
 */
async function writePeople(
  sql: Sql,
  answers: readonly ({ owner: string } & StoreRead)[],
): Promise<{ written: string[]; changed: string[] }> {
  const written: string[] = [];
  const changed: string[] = [];
  for (const { owner, answer, readAt } of answers) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one person at a time: each write locks one row
      if (await writeEntitlement(sql, owner, answer, readAt)) changed.push(owner);
      written.push(owner);
    } catch (error) {
      const code = sqlCode(error);
      if (code !== '23503' && code !== '42501') throw error;
    }
  }
  return { written, changed };
}

export interface WebhookOptions {
  /** The delivery's clock (tests inject it). */
  now: Date;
  /** The time each RevenueCat read starts, stamped on the row (D-164). Default the real clock. */
  clock?: () => Date;
  /** Stops the RevenueCat reads (the request's own deadline). */
  signal?: AbortSignal;
  /** Why RevenueCat could not be read (the function's log). Never the event. */
  onReadError?: (error: unknown) => void;
}

/** Steps 4-7 for an event that is this delivery's to do. */
async function applyNewEvent(
  sql: Sql,
  port: RevenueCatPort,
  event: WebhookEvent,
  opts: WebhookOptions,
): Promise<WebhookOutcome> {
  const { now } = opts;
  const { people, reason } = await peopleNamed(sql, event);
  if (people.length === 0) {
    await finishBillingEvent(sql, event.eventId, { state: 'ignored', reason }, now);
    return 'ignored';
  }
  const at = { clock: opts.clock ?? realClock, signal: opts.signal };
  const answers = await Promise.all(
    people.map(async (owner) => {
      const { answer, readAt } = await readStore(port, owner, at);
      return { owner, answer, readAt };
    }),
  ).catch((error: unknown) => {
    opts.onReadError?.(error);
    return null;
  });
  if (answers === null) {
    await recordBillingReadError(sql, now).catch(() => null);
    await forgetBillingEvent(sql, event.eventId);
    return 'unavailable';
  }
  const { written, changed } = await writePeople(sql, answers);
  if (written.length === 0) {
    await finishBillingEvent(sql, event.eventId, { state: 'ignored', reason: 'not_a_person' }, now);
    return 'ignored';
  }
  await finishBillingEvent(sql, event.eventId, { state: 'applied' }, now);
  await Promise.all(
    changed.map(async (owner) =>
      audit(sql, webhookActor(owner), { action: 'billing.webhook', outcome: 'ok' }).catch(() => null),
    ),
  );
  return 'applied';
}

/**
 * One authenticated webhook delivery (billing.md §5): TEST answered with nothing stored; then once
 * per event id (duplicate, busy, or this delivery's); the people it names read from RevenueCat and
 * their rows replaced; an audit row under each person whose row changed. A RevenueCat failure
 * forgets the event and answers `unavailable`; any other failure forgets it and throws (the adapter
 * answers 503), so RevenueCat's retry does the work again.
 */
export async function applyWebhook(
  sql: Sql,
  port: RevenueCatPort,
  event: WebhookEvent,
  opts: WebhookOptions,
): Promise<WebhookOutcome> {
  if (event.type === 'TEST') return 'test';
  const start = await beginBillingEvent(
    sql,
    { eventId: event.eventId, type: event.type, environment: event.environment },
    opts.now,
  );
  if (start !== 'new') return start;
  try {
    return await applyNewEvent(sql, port, event, opts);
  } catch (error) {
    await forgetBillingEvent(sql, event.eventId).catch(() => null);
    throw error;
  }
}
