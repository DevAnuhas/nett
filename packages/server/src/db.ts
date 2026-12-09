/**
 * The only way server code touches user data.
 *
 * Every request (web session, device token, agent token, OAuth client, cron job) runs inside
 * `withUser`, which opens a transaction and executes
 *     set local role authenticated;
 *     set_config('request.jwt.claims', {"sub": <userId>, "role": "authenticated"}, true)
 * so Postgres RLS (owner_id = auth.uid()) applies to every statement. A read-scoped actor
 * additionally gets `set transaction read only`, so a write attempt fails in the database even
 * if application code has a bug.
 *
 * The raw connection (postgres role) is never handed to use-cases. Only db-system.ts uses it,
 * for token resolution and job enumeration.
 *
 * Runs in Node (Next.js on Vercel, via the Supavisor transaction pooler) and Deno (Edge
 * Functions, via SUPABASE_DB_URL).
 */
import postgres from 'postgres';
import type { ActorType, TokenScope } from '@nett/core/types.ts';
import { withinTime } from './deadline.ts';
import { NettError } from './errors.ts';

export type Sql = postgres.Sql;
export type TxSql = postgres.TransactionSql;

export interface Actor {
  type: ActorType;
  userId: string;
  /** device id / agent token id / OAuth client id / web session id / job name */
  id?: string;
  /** device name / token name / client name, for the audit log */
  label?: string;
  /** Agents only. 'read' forces read-only transactions. */
  scope?: TokenScope;
}

/** Stores originals (statement files, photos) in the private 'originals' bucket. */
export interface BlobStore {
  put: (path: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  /** Short-lived signed URL for the owner to view an original. */
  signedUrl: (path: string, expiresInSeconds: number) => Promise<string>;
}

export interface Ctx {
  readonly tx: TxSql;
  readonly actor: Actor;
  readonly userId: string;
  /** Request clock. Injected so tests are deterministic. */
  readonly now: Date;
  readonly blobs: BlobStore;
}

export interface WithUserOptions {
  readOnly?: boolean;
  now?: Date;
  /**
   * Give up when no pooled connection is free within this many ms (default: wait as long as it
   * takes). The use-case never starts then, so nothing is half-written; the caller gets
   * PoolBusyError. A use-case that has started is never cut short: statement_timeout bounds it.
   */
  acquireTimeoutMs?: number;
}

/** No pooled connection came free in time: the use-case did not run. */
export class PoolBusyError extends Error {
  override name = 'PoolBusyError';
}

export interface DbOptions {
  /** Max pool size. Serverless: keep small. */
  max?: number;
  /**
   * Client limit per query, waiting and running together (postgres.js `query_timeout`; inside a
   * transaction, from when the query is sent). The backstop for a connection that goes silent,
   * where the server's statement_timeout cannot help: the query rejects with QUERY_TIMEOUT once
   * this and postgres.js's 5 s cancel wait have passed, and the pool connects again. Only for pools
   * that never write: a COMMIT cut short this way has an unknown outcome. Default: no limit.
   */
  queryTimeoutMs?: number;
}

/** int8 text → safe integer. Exported for tests. */
export function parseInt8(text: string): number {
  const n = Number(text);
  if (!Number.isSafeInteger(n)) throw new RangeError(`int8 value ${text} is outside the safe integer range`);
  return n;
}

export function createDb(url: string, opts: DbOptions = {}): Sql {
  return postgres(url, {
    prepare: false, // required by the Supavisor transaction pooler
    max: opts.max ?? 3,
    idle_timeout: 20,
    connect_timeout: 10,
    query_timeout: opts.queryTimeoutMs === undefined ? 0 : opts.queryTimeoutMs / 1000,
    types: {
      // int8 → JS number, refusing anything beyond Number.MAX_SAFE_INTEGER (a lost cent is worse
      // than an error). numeric (e.g. sum(bigint)) still arrives as a string: cast it `::bigint`.
      int8: { to: 20, from: [20], serialize: String, parse: parseInt8 },
      // date → 'YYYY-MM-DD' string, never a JS Date (no time-zone shifts on calendar dates).
      date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    },
    transform: { undefined: null },
  });
}

let blobStore: BlobStore | null = null;
/** Each runtime adapter registers its BlobStore once at startup. */
export function registerBlobStore(store: BlobStore): void {
  blobStore = store;
}
function blobs(): BlobStore {
  if (!blobStore) throw new Error('BlobStore not registered');
  return blobStore;
}

/**
 * A storage path inside the owner's prefix: `<userId>/` followed by non-empty segments, none of
 * them `.` or `..` (a URL would resolve those, escaping the prefix), and no backslashes.
 */
export function isOwnerPath(path: string, userId: string): boolean {
  if (!path.startsWith(`${userId}/`) || path.includes('\\')) return false;
  const segments = path.slice(userId.length + 1).split('/');
  return segments.every((s) => s !== '' && s !== '.' && s !== '..');
}

function requireOwnerPath(path: string, userId: string): string {
  if (!isOwnerPath(path, userId)) {
    throw new NettError('permission_denied', 'storage path outside the owner prefix');
  }
  return path;
}

/** The registered store, limited to one owner's prefix (defence in depth under the use-cases). */
export function ownerBlobStore(store: BlobStore, userId: string): BlobStore {
  return {
    put: async (path, bytes, contentType) => store.put(requireOwnerPath(path, userId), bytes, contentType),
    signedUrl: async (path, expiresInSeconds) =>
      store.signedUrl(requireOwnerPath(path, userId), expiresInSeconds),
  };
}

export function isReadOnly(actor: Actor): boolean {
  return (actor.type === 'agent_token' || actor.type === 'oauth') && actor.scope !== 'read_write';
}

/**
 * sql.begin, but giving up when no connection is free within `acquireTimeoutMs`. Still queued at
 * the deadline, the transaction is taken out of the pool's queue (postgres.js `.signal()`), so it
 * never takes a connection from the callers still waiting. One that got its connection just as the
 * deadline passed (its BEGIN on the wire) throws before `body` runs: an empty transaction that
 * rolls back. Either way the caller hears PoolBusyError at the deadline.
 */
async function beginWithin<T>(
  sql: Sql,
  acquireTimeoutMs: number | undefined,
  body: (tx: TxSql) => Promise<T>,
): Promise<T> {
  if (acquireTimeoutMs === undefined) return sql.begin(body) as Promise<T>;
  let state: 'waiting' | 'running' | 'abandoned' = 'waiting';
  const busy = new PoolBusyError(`no database connection was free within ${acquireTimeoutMs} ms`);
  const expired = new AbortController();
  const timer = setTimeout(() => {
    if (state !== 'waiting') return;
    state = 'abandoned';
    expired.abort(busy);
  }, acquireTimeoutMs);
  // oxlint-disable-next-line promise/avoid-new -- a timer racing the pool: no promise API offers one
  const deadline = new Promise<never>((_resolve, reject) => {
    expired.signal.addEventListener('abort', () => {
      reject(busy);
    });
  });
  const work = sql
    .begin(async (tx) => {
      if (state === 'abandoned') throw busy;
      state = 'running';
      clearTimeout(timer);
      return body(tx);
    })
    .signal(expired.signal) as Promise<T>;
  try {
    // race subscribes to `work`, so its later rejection (once abandoned) is handled, not unhandled.
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A single pooled query (not a transaction), given up after `ms` with PoolBusyError. The work gets
 * a signal that aborts at the deadline: pass it to the query (`.signal()`), so one still waiting for
 * a connection is withdrawn, never sent, and one already running is cancelled. (Transactions get
 * the same through withUser's `acquireTimeoutMs`.)
 */
export async function withinDeadline<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  return withinTime(work, ms, () => new PoolBusyError(`no database answer within ${ms} ms`));
}

/** One RLS-scoped transaction as the actor. `readOnly` is decided by the caller. */
async function runAsUser<T>(
  sql: Sql,
  actor: Actor,
  fn: (ctx: Ctx) => Promise<T>,
  opts: { readOnly: boolean; now?: Date; acquireTimeoutMs?: number },
): Promise<T> {
  const { readOnly, now } = opts;
  if (!actor.userId || !/^[0-9a-f-]{36}$/iu.test(actor.userId)) throw new Error('withUser: invalid userId');
  const result = await beginWithin(sql, opts.acquireTimeoutMs, async (tx) => {
    if (readOnly) await tx.unsafe('set transaction read only');
    await tx.unsafe('set local role authenticated');
    const claims = JSON.stringify({ sub: actor.userId, role: 'authenticated', nett_actor: actor.type });
    // Both forms: current auth.uid() reads request.jwt.claims; older definitions (bare Supabase
    // Postgres image, used in CI) read request.jwt.claim.sub.
    await tx`select set_config('request.jwt.claims', ${claims}, true),
                    set_config('request.jwt.claim.sub', ${actor.userId}, true),
                    set_config('request.jwt.claim.role', 'authenticated', true)`;
    const ctx: Ctx = {
      tx,
      actor,
      userId: actor.userId,
      now: now ?? new Date(),
      // Resolved on first use: callers that never touch blobs (audit, ingest, cron) need no store.
      get blobs() {
        return ownerBlobStore(blobs(), actor.userId);
      },
    };
    return fn(ctx);
  });
  return result;
}

export async function withUser<T>(
  sql: Sql,
  actor: Actor,
  fn: (ctx: Ctx) => Promise<T>,
  opts: WithUserOptions = {},
): Promise<T> {
  return runAsUser(sql, actor, fn, {
    readOnly: opts.readOnly === true || isReadOnly(actor),
    now: opts.now,
    acquireTimeoutMs: opts.acquireTimeoutMs,
  });
}

export interface AuditEntry {
  action: string;
  outcome: 'ok' | 'denied' | 'error';
  targetType?: string;
  targetId?: string;
  /** Never secrets, tokens, SMS bodies or file contents. */
  detail?: Record<string, unknown>;
}

/** One audit row in the caller's transaction, pinned by RLS to the actor's own owner. */
export async function writeAuditRow(tx: TxSql, actor: Actor, entry: AuditEntry): Promise<void> {
  await tx`
    insert into nett.audit_log (owner_id, actor_type, actor_id, actor_label, action, target_type, target_id, outcome, detail)
    values (${actor.userId}, ${actor.type}, ${actor.id ?? null}, ${actor.label ?? null}, ${entry.action},
            ${entry.targetType ?? null}, ${entry.targetId ?? null}, ${entry.outcome}, ${tx.json(entry.detail ?? {})})`;
}

/**
 * Writes one audit row in its own transaction (so failures and read-only calls are logged too).
 * Always a writable transaction: a read-scoped actor's use-case runs read-only, its audit row
 * must still be written (RLS still pins the row to the actor's own owner_id).
 */
export async function audit(
  sql: Sql,
  actor: Actor,
  entry: AuditEntry,
  opts: { acquireTimeoutMs?: number } = {},
): Promise<void> {
  await runAsUser(
    sql,
    actor,
    async ({ tx }) => {
      await writeAuditRow(tx, actor, entry);
    },
    { readOnly: false, acquireTimeoutMs: opts.acquireTimeoutMs },
  );
}

/**
 * How long the error row after a PoolBusyError waits for a connection (never longer than the call's
 * own deadline). The call already waited out its whole deadline; its error row is best effort and
 * must not make the caller wait that long a second time, but is still written when the pool frees.
 */
export const BUSY_ERROR_AUDIT_WAIT_MS = 2000;

/** The error row's wait: short after PoolBusyError, otherwise the call's own deadline. */
function errorAuditWait(error: unknown, acquireTimeoutMs: number | undefined): number | undefined {
  if (!(error instanceof PoolBusyError)) return acquireTimeoutMs;
  return Math.min(BUSY_ERROR_AUDIT_WAIT_MS, acquireTimeoutMs ?? BUSY_ERROR_AUDIT_WAIT_MS);
}

export interface AuditedCall<T> extends WithUserOptions {
  /** e.g. 'mcp.get_balances', 'ingest.sms', 'web.answer_question' */
  action: string;
  /** Audit target derived from the result, e.g. the created transaction. */
  target?: (result: T) => { type: string; id: string } | undefined;
  /** Extra audit detail. Never secrets, tokens, SMS bodies or file contents. */
  detail?: Record<string, unknown>;
  /** Detail derived from the result (e.g. what ingest did with an SMS), merged over `detail`. */
  resultDetail?: (result: T) => Record<string, unknown>;
  /**
   * Run the whole transaction once more, after a short jittered pause, when Postgres aborted it as
   * a deadlock, a serialization failure or an unavailable lock (`isTransientConflict`). Only for use-cases that are safe
   * to repeat (ingest: idempotent by fingerprint and same-text dedupe). Never more than once; the
   * audit row then says `retried: 1`.
   */
  retryTransientOnce?: boolean;
}

/** Postgres lock_not_available (55P03): a NOWAIT lock found its row taken. Rolled back whole. */
export function isLockUnavailable(error: unknown): boolean {
  return stringProp(error, 'code') === '55P03';
}

/**
 * Postgres deadlock_detected (40P01), serialization_failure (40001) or lock_not_available
 * (55P03): rolled back whole, and worth one more try. No SMS path takes a NOWAIT lock today; an
 * unavailable lock is retried anyway, so it can never lose an alert the Shortcut won't resend.
 */
export function isTransientConflict(error: unknown): boolean {
  const code = stringProp(error, 'code');
  return code === '40P01' || code === '40001' || isLockUnavailable(error);
}

/** The pause before the one retry: 50-250 ms, jittered so the two sides of a deadlock part. */
async function transientRetryPause(): Promise<void> {
  const ms = 50 + Math.floor(Math.random() * 200);
  // oxlint-disable-next-line promise/avoid-new -- a plain delay: no promise API offers one in every runtime
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * withUser, run once more after a transient conflict when the call allows it. `attempt.retried`
 * says whether the retry ran, whatever the outcome, for the audit row.
 */
async function withUserRetrying<T>(
  sql: Sql,
  actor: Actor,
  fn: (ctx: Ctx) => Promise<T>,
  opts: { call: AuditedCall<T>; attempt: { retried: number } },
): Promise<T> {
  const { call, attempt } = opts;
  try {
    return await withUser(sql, actor, fn, call);
  } catch (error) {
    if (call.retryTransientOnce !== true || !isTransientConflict(error)) throw error;
    await transientRetryPause();
    attempt.retried = 1;
    return withUser(sql, actor, fn, call);
  }
}

/**
 * Runs a use-case as the actor and writes an audit row with the outcome (ok / denied / error).
 * Use for every MCP tool call, every ingest call and every web mutation.
 */
export async function audited<T>(
  sql: Sql,
  actor: Actor,
  call: AuditedCall<T>,
  fn: (ctx: Ctx) => Promise<T>,
): Promise<T> {
  const attempt = { retried: 0 };
  try {
    const result = await withUserRetrying(sql, actor, fn, { call, attempt });
    const { retried } = attempt;
    const target = call.target?.(result);
    const detail =
      call.resultDetail === undefined ? call.detail : { ...call.detail, ...call.resultDetail(result) };
    await audit(sql, actor, {
      action: call.action,
      outcome: 'ok',
      targetType: target?.type,
      targetId: target?.id,
      detail: retried === 0 ? detail : { ...detail, retried },
    });
    return result;
  } catch (error) {
    const { retried } = attempt;
    // Best effort, and never waiting longer than the call itself was willing to; after a busy pool,
    // only briefly (errorAuditWait). (The ok row above waits as long as it takes: its use-case has
    // committed, and failing now would report a write that happened as one that did not.)
    const detail = { ...call.detail, error: errorCode(error) };
    await audit(
      sql,
      actor,
      {
        action: call.action,
        outcome: isRefusal(error) ? 'denied' : 'error',
        detail: retried === 0 ? detail : { ...detail, retried },
      },
      { acquireTimeoutMs: errorAuditWait(error, call.acquireTimeoutMs) },
    ).catch(() => null);
    throw error;
  }
}

/** Reads a string property from an unknown thrown value (postgres errors carry `code`). */
function stringProp(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null || !(key in value)) return null;
  const prop: unknown = Reflect.get(value, key);
  return typeof prop === 'string' ? prop : null;
}

/**
 * A refusal the system chose, not a failure: no permission (isPermissionError), or over a limit
 * (any error with `code: 'rate_limited'`, as the app API's Start over limit throws inside its
 * write). Audited as `denied`, as the app API's per-minute limit is.
 */
export function isRefusal(error: unknown): boolean {
  return isPermissionError(error) || stringProp(error, 'code') === 'rate_limited';
}

/** Postgres insufficient_privilege / read_only_sql_transaction, or a NettError permission_denied. */
export function isPermissionError(error: unknown): boolean {
  if (error instanceof NettError) return error.code === 'permission_denied';
  const code = stringProp(error, 'code');
  return code === '42501' || code === '25006';
}

function errorCode(error: unknown): string {
  if (error instanceof NettError) return error.code;
  return stringProp(error, 'code') ?? (error instanceof Error ? error.name : 'error');
}

/** The single row a query must return (INSERT … RETURNING, lookups that must exist). */
export function one<T>(rows: readonly T[], what = 'row'): T {
  const [first] = rows;
  if (first === undefined) throw new NettError('not_found', `${what} not found`);
  return first;
}

/** The first row, or null. */
export function maybeOne<T>(rows: readonly T[]): T | null {
  const [first] = rows;
  return first ?? null;
}
