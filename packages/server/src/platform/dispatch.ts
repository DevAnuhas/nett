/**
 * Push dispatcher (ARCHITECTURE.md §8.4): sends unsent outbox rows to every subscription of their
 * owner and records the outcome. Runtime-agnostic: the sender is injected (the web app passes a
 * `web-push` sender with VAPID keys; tests pass a fake).
 *
 * No transaction is open while pushes go out, so a slow push service never holds a connection or
 * a row lock. Per owner:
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
import { mapLimit } from './concurrency.ts';
import { toPushPayload } from './notifications.ts';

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
): Promise<{ toSend: NotificationRow[]; subs: SubscriptionRow[]; expired: number; unsent: number }> {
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
              and (n.kind <> 'question'
                or n.created_at <= ${new Date(now.getTime() - CATEGORY_PUSH_WAIT_MS)}
                or not nett.ai_question_pending(n.dedupe_key))
            order by n.created_at, n.id limit ${DISPATCH_LIMITS.maxPerOwner}
            for update skip locked
          )
          update nett.notifications n set claimed_until = ${leaseEnd}
          from picked where n.id = picked.id
          returning n.id, n.kind, n.title, n.body, n.url, n.created_at`),
      ].toSorted(byCreation);
      const subs = [
        ...(await tx<SubscriptionRow[]>`
          select id, endpoint, p256dh, auth from nett.push_subscriptions order by id`),
      ];
      const expired = claimed.filter(
        (r) => now.getTime() - r.created_at.getTime() > DISPATCH_LIMITS.maxAgeMs,
      );
      const live = claimed.filter((r) => !expired.includes(r));
      const unsendable = subs.length === 0 ? live : [];
      await settleUnsent(tx, expired, 'expired', now);
      await settleUnsent(tx, unsendable, 'no_subscriptions', now);
      return {
        toSend: subs.length === 0 ? [] : live,
        subs,
        expired: expired.length,
        unsent: unsendable.length,
      };
    },
    { now },
  );
}

async function settleUnsent(
  tx: TxSql,
  rows: readonly NotificationRow[],
  error: 'expired' | 'no_subscriptions',
  now: Date,
): Promise<void> {
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await tx`
    update nett.notifications set sent_at = ${now}, error = ${error}, claimed_until = null
    where id = any(${ids}::uuid[])`;
}

/** Step 2: one row to every subscription, bounded, outside any transaction. Never throws. */
async function sendRow(
  sender: PushSender,
  subs: readonly SubscriptionRow[],
  row: NotificationRow,
): Promise<SendResult[]> {
  const payload = toPushPayload(row);
  const opts = {
    ttlSeconds: DISPATCH_LIMITS.ttlSeconds,
    urgency: URGENT_KINDS.has(row.kind) ? ('high' as const) : ('normal' as const),
    ...(TOPIC_KINDS.has(row.kind) ? { topic: row.kind.replaceAll('_', '-') } : {}),
  };
  return mapLimit(subs, DISPATCH_LIMITS.sendConcurrency, async (sub): Promise<SendResult> => {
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
}

async function settleRow(
  sql: Sql,
  actor: Actor,
  { row, subs, results }: SentRow,
  now: Date,
): Promise<number> {
  const ok = idsWhere(subs, results, (r) => r.ok);
  const dead = idsWhere(subs, results, isDead);
  const failing = idsWhere(subs, results, (r) => !r.ok && !isDead(r));
  const failures = results.filter((r) => !r.ok);
  // A row delivered at least once, or with no live subscription left, is settled.
  const settled = ok.length > 0 || dead.length === subs.length;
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
      await tx`
        update nett.notifications
        set sent_at = ${settled ? now : null}, error = ${failures.length === 0 ? null : summarise(failures)},
            claimed_until = null
        where id = ${row.id}`;
      return dead.length;
    },
    { now },
  );
}

async function dispatchOwner(sql: Sql, sender: PushSender, userId: string, now: Date): Promise<Totals> {
  const actor = dispatchActor(userId);
  const { toSend, subs: claimedSubs, expired, unsent } = await claim(sql, actor, now);
  const totals: Totals = {
    notifications: toSend.length + expired + unsent,
    sent: 0,
    failed: 0,
    expired,
    pruned: 0,
  };
  let subs = claimedSubs;
  for (const row of toSend) {
    if (subs.length === 0) {
      // Every subscription died on an earlier row: settle the rest unsent.
      // oxlint-disable-next-line no-await-in-loop -- rows go out in order
      await withUser(sql, actor, async ({ tx }) => settleUnsent(tx, [row], 'no_subscriptions', now), { now });
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- rows go out in order
    const results = await sendRow(sender, subs, row);
    // oxlint-disable-next-line no-await-in-loop -- see above
    totals.pruned += await settleRow(sql, actor, { row, subs, results }, now);
    if (results.some((r) => r.ok)) totals.sent += 1;
    else totals.failed += 1;
    subs = liveAfter(subs, results);
  }
  return totals;
}

/** Sends every unsent notification. Failures of one owner never stop the others. */
export async function dispatchNotifications(
  sql: Sql,
  sender: PushSender,
  opts: { now?: Date; ownerIds?: readonly string[] } = {},
): Promise<DispatchSummary & { errors: number }> {
  const now = opts.now ?? new Date();
  const owners =
    opts.ownerIds === undefined
      ? await listOwnersWithUnsentNotifications(sql, DISPATCH_LIMITS.maxOwners)
      : [...new Set(opts.ownerIds)];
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
    dispatchOwner(sql, sender, userId, now).catch(() => null),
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
