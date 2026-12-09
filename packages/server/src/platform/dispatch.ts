/**
 * Push dispatcher (ARCHITECTURE.md §8.4): sends unsent outbox rows to every subscription of their
 * owner and records the outcome. Runtime-agnostic: the sender is injected (the web app passes a
 * `web-push` sender with VAPID keys; tests pass a fake).
 *
 * Web pushes run outside transactions. The explicitly scoped APNs transport holds its current
 * sign-in and registration through the bounded send. Per owner:
 *   1. claim: one short RLS-scoped transaction leases up to 20 unsent rows (`for update skip locked`,
 *      then `claimed_until`), settles the expired ones and, when nobody is subscribed, the rest;
 *   2. send: rows in order, each to every subscription, at most `sendConcurrency` pushes at once;
 *   3. settle: one short transaction per row records it and its subscriptions' outcomes and
 *      releases the lease.
 * The pg_net trigger and the 5-minute sweep never send a leased row twice. A dispatcher that dies
 * mid-send leaves rows that are claimed again when their lease runs out (at-least-once delivery).
 * Dead subscriptions (404/410) are deleted; transient failures are retried until the row is a day old.
 */
import { CATEGORY_PUSH_WAIT_MS } from '../ai/category-queue.ts';
import { withUser } from '../db.ts';
import type { Actor, Sql, TxSql } from '../db.ts';
import { listOwnersWithUnsentNotifications, nextAiPushDeadline } from '../system.ts';
import { deliverOutboxApns } from './apns-outbox.ts';
import type { ApnsOutboxResult, ApnsOutboxSender, ApnsTerminal } from './apns-outbox.ts';
import { mapLimit } from './concurrency.ts';
import { toPushPayload } from './notifications.ts';

export type { ApnsOutboxSender } from './apns-outbox.ts';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type SendResult = { ok: true } | { ok: false; statusCode: number | null; message: string };

export interface PushSender {
  send: (
    target: PushTarget,
    payload: string,
    opts: { ttlSeconds: number; urgency: 'normal' | 'high'; topic?: string },
  ) => Promise<SendResult>;
}

export interface ApnsCanaryReceipt {
  status: 'accepted' | 'rejected' | 'uncertain' | 'unavailable' | 'disabled';
  auditRecorded: boolean | null;
}

export interface DispatchSummary {
  owners: number;
  notifications: number;
  sent: number;
  failed: number;
  expired: number;
  pruned: number;
}

/** Wake on pending outbox timestamps, independently of how long the first push pass takes. */
export async function dispatchAtAiDeadlines(sql: Sql, send: () => Promise<unknown>): Promise<void> {
  const stopAt = Date.now() + CATEGORY_PUSH_WAIT_MS;
  const sends: Promise<unknown>[] = [];
  let after: Date | null = null;
  // The SQL cursor advances strictly. The last deadline is bounded by this dispatch's wait window.
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- advance across distinct outbox deadlines
    const deadline = await nextAiPushDeadline(sql, new Date(), after);
    if (deadline === null || deadline.getTime() > stopAt) break;
    // oxlint-disable-next-line no-await-in-loop, promise/avoid-new -- bound the deadline wait
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.max(0, deadline.getTime() - Date.now()));
    });
    // oxlint-disable-next-line promise/prefer-await-to-then -- a push can fail while the next deadline is still pending
    sends.push(send().catch(() => null));
    after = deadline;
  }
  await Promise.all(sends);
}

export const DISPATCH_LIMITS = {
  maxOwners: 200,
  maxPerOwner: 20,
  maxAgeMs: 86_400_000,
  ttlSeconds: 86_400,
  /** Owners dispatched at once (each uses a connection for its short transactions). */
  ownerConcurrency: 4,
  /** Pushes in flight at once for one owner. */
  sendConcurrency: 4,
  /**
   * How long a claim holds a row. Longer than one owner's worst case: 20 rows, 10 subscriptions
   * each, 4 at a time, 10 s timeout per push = 10 minutes.
   */
  leaseMs: 15 * 60_000,
} as const;

interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string;
  created_at: Date;
  apns_result: ApnsTerminal | null;
}

interface SubscriptionRow extends PushTarget {
  id: string;
}

type Totals = Omit<DispatchSummary, 'owners'>;

const URGENT_KINDS = new Set(['question', 'payday']);
/** Kinds where a newer push should replace a pending older one on the push service. */
const TOPIC_KINDS = new Set(['digest', 'cash_check']);

function isDead(result: SendResult): boolean {
  return !result.ok && (result.statusCode === 404 || result.statusCode === 410);
}

/** Ids of the subscriptions whose push result matches. */
function idsWhere(
  subs: readonly SubscriptionRow[],
  results: readonly SendResult[],
  pick: (result: SendResult) => boolean,
): string[] {
  return subs.filter((_, i) => results[i] !== undefined && pick(results[i])).map((s) => s.id);
}

/** Subscriptions still worth sending to after a row (dead ones are deleted). */
function liveAfter(subs: readonly SubscriptionRow[], results: readonly SendResult[]): SubscriptionRow[] {
  const dead = new Set(idsWhere(subs, results, isDead));
  return subs.filter((s) => !dead.has(s.id));
}

function summarise(results: readonly SendResult[]): string {
  return results
    .map((r) => (r.ok ? 'ok' : `${r.statusCode ?? 'network'}: ${r.message}`.slice(0, 120)))
    .join('; ')
    .slice(0, 500);
}

function byCreation(a: NotificationRow, b: NotificationRow): number {
  return a.created_at.getTime() - b.created_at.getTime() || a.id.localeCompare(b.id);
}

function dispatchActor(userId: string): Actor {
  return { type: 'system', userId, id: 'push-dispatch', label: 'Push dispatcher' };
}

/** Step 1: lease unsent rows, settle the ones that will not be sent, read the subscriptions. */
async function claim(
  sql: Sql,
  actor: Actor,
  now: Date,
  { hasWeb, apnsStart }: { hasWeb: boolean; apnsStart: Date | null },
): Promise<{
  toSend: NotificationRow[];
  subs: SubscriptionRow[];
  leaseEnd: Date;
  delivered: number;
  expired: number;
  unsent: number;
}> {
  return withUser(
    sql,
    actor,
    async ({ tx }) => {
      const leaseEnd = new Date(now.getTime() + DISPATCH_LIMITS.leaseMs);
      const claimed = [
        ...(await tx<NotificationRow[]>`
          with picked as (
            select n.id from nett.notifications n
            where n.sent_at is null and (n.claimed_until is null or n.claimed_until < ${now})
              and (${hasWeb}::boolean or n.apns_result = 'accepted' or n.created_at >= ${apnsStart}::timestamptz)
              and (n.kind <> 'question'
                or n.created_at <= ${new Date(now.getTime() - CATEGORY_PUSH_WAIT_MS)}
                or not nett.ai_question_pending(n.dedupe_key))
            order by n.created_at, n.id
            limit ${apnsStart === null ? DISPATCH_LIMITS.maxPerOwner : DISPATCH_LIMITS.sendConcurrency}
            for update skip locked
          )
          update nett.notifications n set claimed_until = ${leaseEnd}
          from picked where n.id = picked.id
          returning n.id, n.kind, n.title, n.body, n.url, n.created_at, n.apns_result`),
      ].toSorted(byCreation);
      const subs = hasWeb
        ? [
            ...(await tx<SubscriptionRow[]>`
          select id, endpoint, p256dh, auth from nett.push_subscriptions order by id`),
          ]
        : [];
      const delivered = claimed.filter((row) => row.apns_result === 'accepted');
      const pending = claimed.filter((row) => row.apns_result !== 'accepted');
      const expired = pending.filter(
        (r) => now.getTime() - r.created_at.getTime() > DISPATCH_LIMITS.maxAgeMs,
      );
      const live = pending.filter((r) => !expired.includes(r));
      const hasTarget = apnsStart !== null || subs.length > 0;
      const unsendable = hasTarget ? [] : live;
      await settleClaimed(tx, delivered, null, { now, leaseEnd });
      await settleClaimed(tx, expired, 'expired', { now, leaseEnd });
      await settleClaimed(tx, unsendable, 'no_subscriptions', { now, leaseEnd });
      return {
        toSend: hasTarget ? live : [],
        subs,
        leaseEnd,
        delivered: delivered.length,
        expired: expired.length,
        unsent: unsendable.length,
      };
    },
    { now },
  );
}

async function settleClaimed(
  tx: TxSql,
  rows: readonly NotificationRow[],
  error: 'expired' | 'no_subscriptions' | null,
  { now, leaseEnd }: { now: Date; leaseEnd: Date },
): Promise<void> {
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await tx`
    update nett.notifications set sent_at = ${now}, error = ${error}, claimed_until = null
    where id = any(${ids}::uuid[]) and sent_at is null and claimed_until = ${leaseEnd}`;
}

function pushOptions(row: NotificationRow): Parameters<PushSender['send']>[2] {
  return {
    ttlSeconds: DISPATCH_LIMITS.ttlSeconds,
    urgency: URGENT_KINDS.has(row.kind) ? 'high' : 'normal',
    ...(TOPIC_KINDS.has(row.kind) ? { topic: row.kind.replaceAll('_', '-') } : {}),
  };
}

/** Step 2: one row to every web subscription, bounded, outside any transaction. Never throws. */
async function sendRow(
  sender: PushSender | null,
  subs: readonly SubscriptionRow[],
  row: NotificationRow,
  concurrency: number,
): Promise<SendResult[]> {
  if (sender === null || subs.length === 0) return [];
  const payload = toPushPayload(row);
  const opts = pushOptions(row);
  return mapLimit(subs, concurrency, async (sub): Promise<SendResult> => {
    try {
      return await sender.send(sub, payload, opts);
    } catch (error) {
      return { ok: false, statusCode: null, message: error instanceof Error ? error.message : 'send failed' };
    }
  });
}

/** Step 3: record one row and its subscriptions' outcomes, and release the lease. Returns pruned. */
interface SentRow {
  row: NotificationRow;
  subs: readonly SubscriptionRow[];
  results: readonly SendResult[];
  apns: ApnsOutboxResult | null;
  leaseEnd: Date;
}

async function settleRow(
  sql: Sql,
  actor: Actor,
  { row, subs, results, apns, leaseEnd }: SentRow,
  now: Date,
): Promise<number> {
  const ok = idsWhere(subs, results, (r) => r.ok);
  const dead = idsWhere(subs, results, isDead);
  const failing = idsWhere(subs, results, (r) => !r.ok && !isDead(r));
  const failures = results.filter((r) => !r.ok);
  // Keep the existing outbox policy: one successful target settles the row.
  const settled =
    ok.length > 0 || apns?.status === 'accepted' || (dead.length === subs.length && apns?.status !== 'retry');
  // Web failures keep their existing retry behavior. APNs-only retryable rows wait
  // for the binding's cooldown so unrelated outbox triggers cannot hammer APNs.
  const retryAt = !settled && failing.length === 0 && apns?.status === 'retry' ? apns.retryAt : null;
  const nativeError = apns === null || apns.status === 'accepted' ? null : `apns:${apns.status}`;
  const errors = [failures.length > 0 ? summarise(failures) : null, nativeError].filter(
    (message) => message !== null,
  );
  return withUser(
    sql,
    actor,
    async ({ tx }) => {
      if (ok.length > 0) {
        await tx`
          update nett.push_subscriptions set last_success_at = ${now}, failure_count = 0
          where id = any(${ok}::uuid[])`;
      }
      if (failing.length > 0) {
        await tx`
          update nett.push_subscriptions set failure_count = failure_count + 1
          where id = any(${failing}::uuid[])`;
      }
      if (dead.length > 0) await tx`delete from nett.push_subscriptions where id = any(${dead}::uuid[])`;
      const updated = await tx<{ id: string }[]>`
        update nett.notifications
        set sent_at = ${settled ? now : null}, error = ${errors.length === 0 ? null : errors.join('; ').slice(0, 500)},
            claimed_until = ${retryAt}
        where id = ${row.id} and sent_at is null and claimed_until = ${leaseEnd}
        returning id`;
      // Roll back subscription updates too when another worker owns the row.
      if (updated.length === 0) throw new Error('notification lease was replaced');
      return dead.length + (apns?.status === 'retired' && row.apns_result === null ? 1 : 0);
    },
    { now },
  );
}

async function dispatchOwner(
  sql: Sql,
  { sender, apns }: { sender: PushSender | null; apns: ApnsOutboxSender | null },
  userId: string,
  now: Date,
): Promise<Totals> {
  const actor = dispatchActor(userId);
  const native = apns?.binding.ownerId === userId ? apns : null;
  const {
    toSend,
    subs: claimedSubs,
    leaseEnd,
    delivered,
    expired,
    unsent,
  } = await claim(sql, actor, now, { hasWeb: sender !== null, apnsStart: native?.activeFrom ?? null });
  const totals: Totals = {
    notifications: toSend.length + delivered + expired + unsent,
    sent: delivered,
    failed: 0,
    expired,
    pruned: 0,
  };
  let subs = claimedSubs;
  for (const row of toSend) {
    const target = native !== null && row.created_at >= native.activeFrom ? native : null;
    if (subs.length === 0 && target === null) {
      // Every subscription died on an earlier row: settle the rest unsent.
      // oxlint-disable-next-line no-await-in-loop -- rows go out in order
      await withUser(
        sql,
        actor,
        async ({ tx }) => settleClaimed(tx, [row], 'no_subscriptions', { now, leaseEnd }),
        { now },
      );
      continue;
    }
    const sendNative = target !== null && row.apns_result === null;
    let apnsResult: Promise<ApnsOutboxResult> | ApnsOutboxResult | null = null;
    if (sendNative) {
      apnsResult = deliverOutboxApns(sql, actor, target, {
        alert: row,
        now,
        options: pushOptions(row),
        lease: { endsAt: leaseEnd, maxAgeMs: DISPATCH_LIMITS.maxAgeMs, retryMs: DISPATCH_LIMITS.leaseMs },
      });
    } else if (target !== null && row.apns_result !== null) {
      apnsResult = { status: row.apns_result };
    }
    // oxlint-disable-next-line no-await-in-loop -- rows go out in order
    const [results, nativeResult] = await Promise.all([
      sendRow(sender, subs, row, DISPATCH_LIMITS.sendConcurrency - (sendNative ? 1 : 0)),
      apnsResult,
    ]);
    // oxlint-disable-next-line no-await-in-loop -- see above
    totals.pruned += await settleRow(sql, actor, { row, subs, results, apns: nativeResult, leaseEnd }, now);
    if (results.some((r) => r.ok) || nativeResult?.status === 'accepted') totals.sent += 1;
    else totals.failed += 1;
    subs = liveAfter(subs, results);
  }
  return totals;
}

/** Sends every unsent notification. Failures of one owner never stop the others. */
export async function dispatchNotifications(
  sql: Sql,
  sender: PushSender | null,
  opts: { now?: Date; ownerIds?: readonly string[]; apns?: ApnsOutboxSender | null } = {},
): Promise<DispatchSummary & { errors: number }> {
  const now = opts.now ?? new Date();
  const apns = opts.apns ?? null;
  let allowedOwners = opts.ownerIds;
  if (sender === null) {
    allowedOwners =
      apns !== null && (opts.ownerIds?.includes(apns.binding.ownerId) ?? true) ? [apns.binding.ownerId] : [];
  }
  const owners =
    allowedOwners === undefined
      ? await listOwnersWithUnsentNotifications(sql, DISPATCH_LIMITS.maxOwners)
      : [...new Set(allowedOwners)];
  const summary = {
    owners: owners.length,
    notifications: 0,
    sent: 0,
    failed: 0,
    expired: 0,
    pruned: 0,
    errors: 0,
  };
  const outcomes = await mapLimit(owners, DISPATCH_LIMITS.ownerConcurrency, async (userId) =>
    dispatchOwner(sql, { sender, apns }, userId, now).catch(() => null),
  );
  for (const outcome of outcomes) {
    if (outcome === null) {
      summary.errors += 1;
      continue;
    }
    summary.notifications += outcome.notifications;
    summary.sent += outcome.sent;
    summary.failed += outcome.failed;
    summary.expired += outcome.expired;
    summary.pruned += outcome.pruned;
  }
  return summary;
}
