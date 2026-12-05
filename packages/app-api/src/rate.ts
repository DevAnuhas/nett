/**
 * Per-user rate limit of the app API (docs/ios/ARCHITECTURE.md §4.1): 120 requests and 20 writes
 * a clock minute, counted atomically in Postgres (nett.app_rate, migration 20261204210000).
 *
 * One `insert … on conflict do update … returning` statement per request, before the call runs:
 * concurrent requests serialise on the user's row for the minute, so each sees a distinct count
 * and a burst cannot pass the limit (the same pattern as nett.ingest_rate). Every request counts,
 * refused ones included.
 */
import { one, withUser } from '@nett/server/db.ts';
import type { Actor, Sql } from '@nett/server/db.ts';
import { APP_LIMITS } from './limits.ts';

const MINUTE_MS = 60_000;
/** Counter rows older than this are deleted as the user's next request comes in. */
const ROWS_KEPT_MS = 10 * MINUTE_MS;

export interface RateCounts {
  requests: number;
  writes: number;
}

/** The minute bucket a request falls in. */
export function rateMinute(now: Date): Date {
  return new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
}

/** Whole seconds until the current minute ends (1..60): the Retry-After of a refusal. */
export function retryAfterSeconds(now: Date): number {
  const left = rateMinute(now).getTime() + MINUTE_MS - now.getTime();
  return Math.max(1, Math.ceil(left / 1000));
}

/**
 * Which limit this request is over, if any: `requests` once the minute's 121st request arrives,
 * `writes` once a write is the 21st of the minute. Reads are never refused for writes.
 */
export function overLimit(counts: RateCounts, isWrite: boolean): 'requests' | 'writes' | null {
  if (counts.requests > APP_LIMITS.requestsPerMinute) return 'requests';
  if (isWrite && counts.writes > APP_LIMITS.writesPerMinute) return 'writes';
  return null;
}

/** The first refusal of a window: the only one audited (repeated 429s must not become a write path). */
export function isFirstRefusal(counts: RateCounts, isWrite: boolean): boolean {
  const over = overLimit(counts, isWrite);
  if (over === 'requests') return counts.requests === APP_LIMITS.requestsPerMinute + 1;
  if (over === 'writes') return counts.writes === APP_LIMITS.writesPerMinute + 1;
  return false;
}

export interface CountOptions {
  isWrite: boolean;
  /** Give up when no connection is free within this many ms (PoolBusyError); default: wait. */
  acquireTimeoutMs?: number;
}

/** Counts this request against the user's current minute and returns the minute's totals. */
export async function countRequest(
  sql: Sql,
  actor: Actor,
  now: Date,
  opts: CountOptions,
): Promise<RateCounts> {
  const minute = rateMinute(now);
  const write = opts.isWrite ? 1 : 0;
  return withUser(
    sql,
    actor,
    async ({ tx, userId }) => {
      await tx`
      delete from nett.app_rate
      where owner_id = ${userId} and minute < ${new Date(minute.getTime() - ROWS_KEPT_MS)}`;
      return one(
        await tx<RateCounts[]>`
        insert into nett.app_rate (owner_id, minute, requests, writes)
        values (${userId}, ${minute}, 1, ${write})
        on conflict (owner_id, minute) do update
          set requests = nett.app_rate.requests + 1, writes = nett.app_rate.writes + excluded.writes
        returning requests, writes`,
      );
    },
    { acquireTimeoutMs: opts.acquireTimeoutMs },
  );
}
