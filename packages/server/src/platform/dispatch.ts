/**
 * Push dispatcher (ARCHITECTURE.md §8.4): sends unsent outbox rows to every subscription of their
 * owner and records the outcome. Runtime-agnostic: the sender is injected (the web app passes a
 * `web-push` sender with VAPID keys; tests pass a fake).
 *
 * Per owner, one RLS-scoped transaction claims rows with `for update skip locked`, so the pg_net
 * trigger and the 5-minute sweep never send the same row twice. Dead subscriptions (404/410) are
 * deleted; transient failures are retried until the row is a day old.
 */
import { withUser } from '../db.ts';
import type { Actor, Sql, TxSql } from '../db.ts';
import { listOwnersWithUnsentNotifications } from '../system.ts';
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

export interface DispatchSummary {
  owners: number;
  notifications: number;
  sent: number;
  failed: number;
  expired: number;
  pruned: number;
}

export const DISPATCH_LIMITS = {
  maxOwners: 200,
  maxPerOwner: 20,
  maxAgeMs: 86_400_000,
  ttlSeconds: 86_400,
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

const URGENT_KINDS = new Set(['question', 'payday']);
/** Kinds where a newer push should replace a pending older one on the push service. */
const TOPIC_KINDS = new Set(['digest', 'cash_check']);

function isDead(result: SendResult): boolean {
  return !result.ok && (result.statusCode === 404 || result.statusCode === 410);
}

function summarise(results: readonly SendResult[]): string {
  return results
    .map((r) => (r.ok ? 'ok' : `${r.statusCode ?? 'network'}: ${r.message}`.slice(0, 120)))
    .join('; ')
    .slice(0, 500);
}

async function sendOne(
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
  return Promise.all(
    subs.map(async (sub) => {
      try {
        return await sender.send(sub, payload, opts);
      } catch (error) {
        return {
          ok: false,
          statusCode: null,
          message: error instanceof Error ? error.message : 'send failed',
        };
      }
    }),
  );
}

async function recordSubscriptionOutcomes(
  tx: TxSql,
  subs: readonly SubscriptionRow[],
  results: readonly SendResult[],
  now: Date,
): Promise<number> {
  let pruned = 0;
  await Promise.all(
    subs.map(async (sub, i) => {
      const result = results[i];
      if (result === undefined) return;
      if (result.ok) {
        await tx`update nett.push_subscriptions set last_success_at = ${now}, failure_count = 0 where id = ${sub.id}`;
      } else if (isDead(result)) {
        pruned += 1;
        await tx`delete from nett.push_subscriptions where id = ${sub.id}`;
      } else {
        await tx`update nett.push_subscriptions set failure_count = failure_count + 1 where id = ${sub.id}`;
      }
    }),
  );
  return pruned;
}

async function dispatchOwner(
  sql: Sql,
  sender: PushSender,
  userId: string,
  now: Date,
): Promise<Omit<DispatchSummary, 'owners'>> {
  const actor: Actor = { type: 'system', userId, id: 'push-dispatch', label: 'Push dispatcher' };
  return withUser(
    sql,
    actor,
    async ({ tx }) => {
      const totals = { notifications: 0, sent: 0, failed: 0, expired: 0, pruned: 0 };
      const rows = await tx<NotificationRow[]>`
        select id, kind, title, body, url, created_at from nett.notifications
        where sent_at is null order by created_at, id limit ${DISPATCH_LIMITS.maxPerOwner}
        for update skip locked`;
      let subs = [
        ...(await tx<
          SubscriptionRow[]
        >`select id, endpoint, p256dh, auth from nett.push_subscriptions order by id`),
      ];
      for (const row of rows) {
        totals.notifications += 1;
        if (now.getTime() - row.created_at.getTime() > DISPATCH_LIMITS.maxAgeMs) {
          totals.expired += 1;
          // oxlint-disable-next-line no-await-in-loop -- one row at a time inside the claiming transaction
          await tx`update nett.notifications set sent_at = ${now}, error = 'expired' where id = ${row.id}`;
          continue;
        }
        if (subs.length === 0) {
          // oxlint-disable-next-line no-await-in-loop -- one row at a time inside the claiming transaction
          await tx`update nett.notifications set sent_at = ${now}, error = 'no_subscriptions' where id = ${row.id}`;
          continue;
        }
        // oxlint-disable-next-line no-await-in-loop -- rows go out in order; subscriptions in parallel
        const results = await sendOne(sender, subs, row);
        // oxlint-disable-next-line no-await-in-loop -- see above
        totals.pruned += await recordSubscriptionOutcomes(tx, subs, results, now);
        subs = subs.filter((_, i) => !isDead(results[i] ?? { ok: true }));
        const delivered = results.some((r) => r.ok);
        const failures = results.filter((r) => !r.ok);
        if (delivered) totals.sent += 1;
        else totals.failed += 1;
        const error = failures.length === 0 ? null : summarise(failures);
        // A row with no live subscription left, or delivered at least once, is settled.
        const settled = delivered || subs.length === 0;
        // oxlint-disable-next-line no-await-in-loop -- see above
        await tx`update nett.notifications set sent_at = ${settled ? now : null}, error = ${error} where id = ${row.id}`;
      }
      return totals;
    },
    { now },
  );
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
  const outcomes = await Promise.allSettled(
    owners.map(async (userId) => dispatchOwner(sql, sender, userId, now)),
  );
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      summary.errors += 1;
      continue;
    }
    summary.notifications += outcome.value.notifications;
    summary.sent += outcome.value.sent;
    summary.failed += outcome.value.failed;
    summary.expired += outcome.value.expired;
    summary.pruned += outcome.value.pruned;
  }
  return summary;
}
