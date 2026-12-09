import { one, withUser } from '../db.ts';
import type { Actor, Sql, TxSql } from '../db.ts';
import type { ApnsCanaryBinding } from './apns-canary.ts';

export interface ApnsOutboxAlert {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string;
}

export type ApnsTerminal = 'accepted' | 'retired' | 'rejected' | 'uncertain' | 'unavailable';
type ApnsTransportResult =
  | { status: Exclude<ApnsTerminal, 'unavailable' | 'retired'> | 'retry' }
  | { status: 'retired'; invalidatedAt?: number };
export type ApnsOutboxResult = { status: ApnsTerminal } | { status: 'retry'; retryAt: Date };

export interface ApnsOutboxSender {
  binding: ApnsCanaryBinding;
  activeFrom: Date;
  send: (
    token: string,
    alert: ApnsOutboxAlert,
    options: { urgency: 'normal' | 'high'; topic?: string },
  ) => Promise<ApnsTransportResult>;
}

interface ApnsLease {
  endsAt: Date;
  maxAgeMs: number;
  retryMs: number;
}

async function finishApns(tx: TxSql, id: string, result: ApnsTerminal | null): Promise<void> {
  await tx`update nett.notifications set apns_result = ${result} where id = ${id}`;
}

/**
 * Dispatch only the operator-selected development binding. Commit the uncertain result first,
 * then check the exact lease and hold the existing sign-in and token fence during the bounded
 * provider request. Only a known retry response reopens the APNs attempt.
 */
export async function deliverOutboxApns(
  sql: Sql,
  actor: Actor,
  sender: ApnsOutboxSender,
  {
    alert,
    lease,
    options,
    now,
  }: {
    alert: ApnsOutboxAlert;
    lease: ApnsLease;
    options: Parameters<ApnsOutboxSender['send']>[2];
    now: Date;
  },
): Promise<ApnsOutboxResult> {
  const { binding, activeFrom } = sender;
  if (actor.type !== 'system' || actor.userId !== binding.ownerId) return { status: 'unavailable' };
  const marked = await withUser(
    sql,
    actor,
    async ({ tx }) =>
      tx<{ id: string }[]>`
      update nett.notifications set apns_result = 'uncertain'
      where id = ${alert.id} and sent_at is null and claimed_until = ${lease.endsAt}
        and claimed_until > clock_timestamp() and apns_result is null and created_at >= ${activeFrom}
      returning id`,
  );
  if (marked.length === 0) return { status: 'unavailable' };

  return withUser<ApnsOutboxResult>(sql, actor, async ({ tx }) => {
    // This deployed RPC locks Auth, the owner profile, the development token and the live sign-in
    // in the registration order. It does not claim or send a canary.
    const { token } = one(
      await tx<{ token: string | null }[]>`
      select nett.lock_apns_canary_target(${binding.bindingId}, ${binding.sessionId}) as token
    `,
    );
    const [outbox] = await tx<{ created_at: Date }[]>`
      select created_at from nett.notifications
      where id = ${alert.id} and sent_at is null and claimed_until = ${lease.endsAt}
        and apns_result = 'uncertain' and created_at >= ${activeFrom}
      for update`;
    if (outbox === undefined) return { status: 'unavailable' };
    if (token === null) {
      await finishApns(tx, alert.id, 'unavailable');
      return { status: 'unavailable' };
    }
    const [current] = await tx<
      {
        apns_retry_after: Date | null;
        last_seen_at: Date;
      }[]
    >`
      select apns_retry_after, last_seen_at
      from nett.apns_tokens where id = ${binding.bindingId} and environment = 'development'
        and sign_in_session_id = ${binding.sessionId} and token = ${token}
      for update`;
    if (current === undefined) {
      await finishApns(tx, alert.id, 'unavailable');
      return { status: 'unavailable' };
    }
    // A row can wait on FOR UPDATE after its WHERE predicate passed. Read time after all locks.
    const { at } = one(
      await tx<{ at: Date }[]>`
      select greatest(clock_timestamp(), ${now}::timestamptz) as at`,
    );
    if (at >= lease.endsAt || at.getTime() - outbox.created_at.getTime() > lease.maxAgeMs) {
      await finishApns(tx, alert.id, 'unavailable');
      return { status: 'unavailable' };
    }
    const { apns_retry_after: retryAfter, last_seen_at: lastSeenAt } = current;
    if (retryAfter !== null && retryAfter > at) {
      await finishApns(tx, alert.id, null);
      return { status: 'retry', retryAt: retryAfter };
    }
    const result = await sender.send(token, alert, options).catch(() => ({ status: 'uncertain' as const }));
    if (result.status === 'retry') {
      const retryAt = new Date(at.getTime() + lease.retryMs);
      await tx`update nett.apns_tokens set apns_retry_after = ${retryAt}
        where id = ${binding.bindingId}`;
      await finishApns(tx, alert.id, null);
      return { status: 'retry', retryAt };
    }
    if (
      result.status === 'retired' &&
      (result.invalidatedAt === undefined || result.invalidatedAt >= lastSeenAt.getTime())
    ) {
      await tx`select nett.unregister_apns_token(${token}, ${binding.sessionId}, false)`;
    } else if (result.status === 'retired') {
      await finishApns(tx, alert.id, 'rejected');
      return { status: 'rejected' };
    }
    await finishApns(tx, alert.id, result.status);
    return { status: result.status };
  }).catch((): ApnsOutboxResult => ({ status: 'uncertain' }));
}
