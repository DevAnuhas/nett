/**
 * Owner: platform builder. The ONLY module that uses the raw connection (postgres role).
 * Token resolution (before the owner is known), job enumeration, what deleting an account asks
 * of Supabase Auth's own tables, and what the scheduled clean-up of stored files asks across owners
 * (D-119). Nothing here reads user data beyond ids.
 */
import type { CategoryLease } from './ai/category-queue.ts';
import type { Sql, TxSql } from './db.ts';
import type { TokenScope } from '@nett/core/types.ts';
import { isTokenShape, sha256Hex } from './platform/tokens.ts';
import { sqlState } from './access.ts';
import { isUuid } from './platform/validate.ts';
import type { LogoResolution, MerchantLogoSource } from './merchant-logos/resolve.ts';
import type { StoreEntitlement } from '@nett/core/billing.ts';

/**
 * Hash of a value that is never a real token's hash. Malformed tokens still run one hash and one
 * lookup, so unknown, malformed and revoked tokens all cost the same and answer the same (null).
 */
const NO_TOKEN = 'nett:no-such-token';

/** Public, approved raster data only. No merchant source or review candidate is returned. */
export async function publishedMerchantLogo(
  sql: Sql,
  id: string,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (!isUuid(id)) return null;
  const [row] = await sql<{ png: Uint8Array | null }[]>`
    select nett.published_merchant_logo(${id}) as png`.signal(signal);
  return row?.png ?? null;
}

interface MerchantLogoCheck {
  merchant_key: string;
  revision: string;
  source: MerchantLogoSource;
}

export async function claimMerchantLogoCheck(sql: Sql, now: Date): Promise<MerchantLogoCheck | null> {
  const [check] = await sql<MerchantLogoCheck[]>`select * from nett.claim_merchant_logo_check(${now})`;
  return check ?? null;
}

export async function saveScheduledMerchantLogo(
  sql: Sql,
  check: MerchantLogoCheck,
  logo: LogoResolution,
): Promise<void> {
  const found = logo.status === 'review' ? logo : null;
  await sql`select nett.save_scheduled_merchant_logo(${check.merchant_key}, ${check.revision},
    ${found?.origin ?? null}, ${found?.sourceUrl ?? null}, ${found?.image.png ?? null},
    ${found?.image.width ?? null}, ${found?.image.height ?? null}, ${logo.appStoreFailure ?? null})`;
}

async function lookupHash(kind: 'device' | 'agent', token: string): Promise<string> {
  return sha256Hex(isTokenShape(kind, token) ? token : NO_TOKEN);
}

/**
 * Device token -> owner. Updates last_used_at. `recentCount` = originals this device stored in the
 * last minute (informational; the ingest rate limit counts every audited call, see platform/ingest-http.ts).
 * Unknown, malformed and revoked tokens all return null.
 */
export async function resolveDeviceToken(
  sql: Sql,
  token: string,
): Promise<{ userId: string; deviceId: string; deviceName: string; recentCount: number } | null> {
  const hash = await lookupHash('device', token);
  const rows = await sql<
    { owner_id: string; device_id: string; device_name: string; recent_count: number }[]
  >`
    select owner_id, device_id, device_name, recent_count from nett.resolve_device_token(${hash})`;
  const [row] = rows;
  if (row === undefined || !isTokenShape('device', token)) return null;
  return {
    userId: row.owner_id,
    deviceId: row.device_id,
    deviceName: row.device_name,
    recentCount: row.recent_count,
  };
}

/** Personal access token -> owner + scope. Updates last_used_at. Unknown, revoked, expired: null. */
export async function resolveAgentToken(
  sql: Sql,
  token: string,
  opts: { readOnly?: boolean } = {},
): Promise<{ userId: string; tokenId: string; tokenName: string; scope: TokenScope } | null> {
  const hash = await lookupHash('agent', token);
  const resolve = opts.readOnly === true ? sql`nett.peek_agent_token` : sql`nett.resolve_agent_token`;
  const rows = await sql<{ owner_id: string; token_id: string; token_name: string; scope: TokenScope }[]>`
    select owner_id, token_id, token_name, scope::text from ${resolve}(${hash})`;
  const [row] = rows;
  if (row === undefined || !isTokenShape('agent', token)) return null;
  return { userId: row.owner_id, tokenId: row.token_id, tokenName: row.token_name, scope: row.scope };
}

/**
 * The user's active Nett grant for an OAuth client, after the client's access token was verified.
 * Updates last_used_at. No grant, or a revoked one: null.
 */
export async function resolveOAuthGrant(
  sql: Sql,
  userId: string,
  clientId: string,
  opts: { readOnly?: boolean } = {},
): Promise<{ grantId: string; clientName: string | null; scope: TokenScope } | null> {
  if (!isUuid(userId) || clientId.length === 0 || clientId.length > 200) return null;
  const resolve = opts.readOnly === true ? sql`nett.peek_oauth_grant` : sql`nett.resolve_oauth_grant`;
  const rows = await sql<{ grant_id: string; client_name: string | null; scope: TokenScope }[]>`
    select grant_id, client_name, scope::text from ${resolve}(${userId}, ${clientId})`;
  const [row] = rows;
  if (row === undefined) return null;
  return { grantId: row.grant_id, clientName: row.client_name, scope: row.scope };
}

/** Every owner with their scheduling preferences, for the hourly tick (nett.list_job_owners). */
export async function listOwnersForJobs(
  sql: Sql,
): Promise<
  { userId: string; timeZone: string; digestHour: number; cashCheckWeekday: number; isDemo: boolean }[]
> {
  const rows = await sql<
    {
      owner_id: string;
      timezone: string;
      digest_hour: number;
      cash_check_weekday: number;
      is_demo: boolean;
    }[]
  >`select owner_id, timezone, digest_hour, cash_check_weekday, is_demo from nett.list_job_owners()`;
  return rows.map((r) => ({
    userId: r.owner_id,
    timeZone: r.timezone,
    digestHour: r.digest_hour,
    cashCheckWeekday: r.cash_check_weekday,
    isDemo: r.is_demo,
  }));
}

/** Books the maximum reserved cost for an abandoned request. No owner or text is read. */
export async function finalizeAbandonedAiBudget(sql: Sql, now: Date): Promise<number> {
  const [row] = await sql<{ settled: number }[]>`
    select nett.ai_finalize_abandoned_budget(${now}) as settled`;
  return row?.settled ?? 0;
}

/** Claims the next bounded batch of category jobs. Model context is read later under owner RLS. */
export async function claimAiCategories(sql: Sql, now: Date, limit: number): Promise<CategoryLease[]> {
  return [
    ...(await sql<CategoryLease[]>`
    select * from nett.ai_claim_categories(${now}, ${limit})`),
  ];
}

export async function nextAiPushDeadline(sql: Sql, now: Date, after: Date | null): Promise<Date | null> {
  const [row] = await sql<
    { deadline: Date | null }[]
  >`select nett.ai_next_push_deadline(${now}, ${after}) as deadline`;
  return row?.deadline ?? null;
}

/** Owners with notifications still to send, oldest first (ids only; the dispatcher reads rows through RLS). */
export async function listOwnersWithUnsentNotifications(sql: Sql, limit = 200): Promise<string[]> {
  const rows = await sql<{ owner_id: string }[]>`
    select owner_id from nett.list_owners_with_unsent_notifications(${limit})`;
  return rows.map((r) => r.owner_id);
}

/**
 * Wipes every row of a demo workspace and re-bootstraps it (nett.wipe_demo_owner). The function
 * itself refuses any owner whose profile is not is_demo. Returns the number of rows deleted.
 */
export async function wipeDemoOwner(sql: Sql, userId: string): Promise<number> {
  if (!isUuid(userId)) throw new RangeError('wipeDemoOwner: invalid user id');
  const rows = await sql<{ deleted: number }[]>`select nett.wipe_demo_owner(${userId}) as deleted`;
  return rows[0]?.deleted ?? 0;
}

/**
 * Logs that Nett asked Supabase Auth to send a sign-in email (nett.record_auth_email_send): when
 * only, never an address or a user, because the built-in mailer's limit is project-wide. Rows older
 * than a day are pruned in the same call.
 */
export async function recordAuthEmailSend(sql: Sql | TxSql, at: Date): Promise<void> {
  await sql`select nett.record_auth_email_send(${at})`;
}

/** The oldest logged sign-in email sent after `since`, or null when there was none. */
export async function oldestAuthEmailSendSince(sql: Sql | TxSql, since: Date): Promise<Date | null> {
  const rows = await sql<{ oldest: Date | null }[]>`select nett.oldest_auth_email_send(${since}) as oldest`;
  return rows[0]?.oldest ?? null;
}

/**
 * A person's own sign-in, as a verified access token names it: its `sub` and its `session_id`.
 * Named fields, never two positional strings, so the user and the session can't be swapped.
 */
export interface SignInSession {
  userId: string;
  sessionId: string;
}

/** An OAuth client's grant session, as its verified access token names it: `sub`, `session_id`, `client_id`. */
export interface ClientSession {
  userId: string;
  sessionId: string;
  clientId: string;
}

/**
 * Withdraws a session check: still waiting for a connection, it is never sent; running, it is
 * cancelled. A signal alone doesn't bound the wait: for a query with parameters postgres.js first
 * waits on a Parse/Describe round trip, and an abort during it only marks the query halted (no
 * cancel, no reject). So callers race the check with withinDeadline (db.ts), which answers at the
 * deadline whatever the database does, and passes its signal here.
 */
export interface SessionCheckOptions {
  signal?: AbortSignal;
}

/**
 * How long the app API's and MCP's session checks may wait, for a pool connection and the query
 * together, before the answer is unknown: a 503 with Retry-After, never a sign-out (D-090, D-118).
 * Both Edge functions have a pool of two connections. When both are busy, or the database stops
 * answering with the query on the wire, the caller gets a 503 to retry instead of a request held
 * until the runtime kills it. The web bounds the same check with its own READ_ACQUIRE_TIMEOUT_MS.
 */
export const SESSION_CHECK_TIMEOUT_MS = 8000;

/**
 * Whether a person's own sign-in session is still live (nett.sign_in_session_is_active, D-118): the
 * session exists, belongs to `userId`, is not an OAuth client's (D-111's second layer) and has not
 * reached its end time. The web and the app API ask on every request on top of the access token's
 * signature, so a token whose session was ended (a link tapped, Sign out) stops working at once.
 * An id that is not a UUID is false without asking. Throws when the database cannot answer.
 * Callers treat that as unknown, never as signed out: the web signs nobody in and ends nothing, the
 * app API answers 503 (D-090).
 */
export async function signInSessionIsActive(
  sql: Sql | TxSql,
  session: SignInSession,
  opts: SessionCheckOptions = {},
): Promise<boolean> {
  if (!isUuid(session.sessionId) || !isUuid(session.userId)) return false;
  const rows = await sql<{ active: boolean }[]>`
    select nett.sign_in_session_is_active(${session.sessionId}, ${session.userId}) as active`.signal(
    opts.signal,
  );
  return rows[0]?.active === true;
}

/**
 * Whether an OAuth client's grant session is still live (nett.client_session_is_active, D-118): the
 * session exists, belongs to `userId` and to `clientId`, and has not reached its end time. MCP asks
 * for every OAuth access token, so a client's token stops working once the person's sessions end
 * (Sign out everywhere, account deletion), not up to an hour later when it expires. An id that is
 * not a UUID (GoTrue's client ids are) is false without asking. Throws when the database cannot
 * answer: MCP answers 503, never 401.
 */
export async function clientSessionIsActive(
  sql: Sql | TxSql,
  session: ClientSession,
  opts: SessionCheckOptions = {},
): Promise<boolean> {
  if (!isUuid(session.sessionId) || !isUuid(session.userId) || !isUuid(session.clientId)) return false;
  const rows = await sql<{ active: boolean }[]>`
    select nett.client_session_is_active(${session.sessionId}, ${session.userId}, ${session.clientId}) as active`.signal(
    opts.signal,
  );
  return rows[0]?.active === true;
}

/**
 * Whether the auth user still exists (nett.auth_user_exists). Deleting an account asks this after
 * Auth's delete instead of trusting Auth's answer, which can be lost on the way back (D-107). Throws
 * when the database cannot answer: the caller reads that as unknown, never as gone or still here.
 * `signal` withdraws the query, as for the session checks.
 */
export async function authUserExists(
  sql: Sql | TxSql,
  userId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<boolean> {
  if (!isUuid(userId)) throw new RangeError('authUserExists: invalid user id');
  const rows = await sql<{ present: boolean }[]>`
    select nett.auth_user_exists(${userId}) as present`.signal(opts.signal);
  const present = rows[0]?.present;
  if (typeof present !== 'boolean') throw new TypeError('authUserExists: no answer');
  return present;
}

/**
 * The id GoTrue names as the actor of every Admin API event (the secret key's service actor). No
 * auth user has it, so it must never be purged: that would erase every account's Admin API trail.
 */
const AUTH_SERVICE_ACTOR = '00000000-0000-0000-0000-000000000000';

/**
 * Removes Supabase Auth's audit log entries (auth.audit_log_entries) that name a deleted user: their
 * id, email and IP address, which nothing cascades (nett.purge_auth_audit). Refused while the user
 * still exists, and for Auth's service actor (the nil id), here and in the function itself. Returns
 * how many entries went. `signal` withdraws the query.
 */
export async function purgeAuthAuditLog(
  sql: Sql | TxSql,
  userId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<number> {
  if (!isUuid(userId)) throw new RangeError('purgeAuthAuditLog: invalid user id');
  if (userId.toLowerCase() === AUTH_SERVICE_ACTOR) {
    throw new RangeError('purgeAuthAuditLog: the nil id is Auth’s service actor, not a user');
  }
  const rows = await sql<{ removed: number }[]>`
    select nett.purge_auth_audit(${userId}) as removed`.signal(opts.signal);
  return rows[0]?.removed ?? 0;
}

/** Ids per call to nett.auth_users_absent: the function refuses more. */
const ABSENT_IDS_PER_CALL = 1000;

/**
 * Of these ids, the ones no auth user has (nett.auth_users_absent), in the order given: the owners of
 * Storage folders whose account is gone (D-119). At most 1000 per call; every id must be a uuid.
 * `signal` withdraws the query.
 */
export async function absentAuthUsers(
  sql: Sql | TxSql,
  ids: readonly string[],
  opts: { signal?: AbortSignal } = {},
): Promise<string[]> {
  if (ids.length > ABSENT_IDS_PER_CALL) {
    throw new RangeError(`absentAuthUsers: at most ${ABSENT_IDS_PER_CALL} ids per call`);
  }
  if (!ids.every((id) => isUuid(id))) throw new RangeError('absentAuthUsers: invalid user id');
  if (ids.length === 0) return [];
  const rows = await sql<{ id: string }[]>`
    select id from nett.auth_users_absent(${ids}::uuid[]) as id`.signal(opts.signal);
  const absent = new Set(rows.map((r) => r.id.toLowerCase()));
  return ids.filter((id) => absent.has(id.toLowerCase()));
}

/**
 * Owners who still exist whose last failed Start over removal of stored files (an outcome row
 * `web.start_over_files` or `app.reset_workspace_files`, outcome `error`) is older than `before` and
 * not yet followed by the clean-up's `system.start_over_files_removed` row, oldest first, at most
 * `limit` (nett.start_over_leftovers, D-119). `signal` withdraws the query.
 */
export async function listStartOverLeftovers(
  sql: Sql | TxSql,
  query: { before: Date; limit: number },
  opts: { signal?: AbortSignal } = {},
): Promise<{ ownerId: string; failedAt: Date }[]> {
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 1000) {
    throw new RangeError('listStartOverLeftovers: limit must be 1 to 1000');
  }
  const rows = await sql<{ owner_id: string; failed_at: Date }[]>`
    select owner_id, failed_at from nett.start_over_leftovers(${query.before}, ${query.limit})`.signal(
    opts.signal,
  );
  return rows.map((r) => ({ ownerId: r.owner_id, failedAt: r.failed_at }));
}

/**
 * Starts a run of the clean-up's record (nett.begin_storage_sweep): its id, or null while another
 * run started in the last 15 minutes has not finished. Records older than 30 days are pruned in the
 * same call. `signal` withdraws the query.
 */
export async function beginStorageSweep(
  sql: Sql | TxSql,
  run: { startedAt: Date; dryRun: boolean },
  opts: { signal?: AbortSignal } = {},
): Promise<string | null> {
  const rows = await sql<{ id: string | null }[]>`
    select nett.begin_storage_sweep(${run.startedAt}, ${run.dryRun}) as id`.signal(opts.signal);
  return rows[0]?.id ?? null;
}

/**
 * Finishes a run's record (nett.finish_storage_sweep): its counts (never a path or a file name),
 * whether a cap stopped it short, and part 1's owner ids (gone accounts only). Throws when the run
 * is unknown or already finished. `signal` withdraws the query.
 */
export async function finishStorageSweep(
  sql: Sql | TxSql,
  runId: string,
  record: {
    finishedAt: Date;
    counts: Record<string, unknown>;
    capped: boolean;
    goneOwnerIds: readonly string[];
  },
  opts: { signal?: AbortSignal } = {},
): Promise<void> {
  if (!isUuid(runId)) throw new RangeError('finishStorageSweep: invalid run id');
  if (!record.goneOwnerIds.every((id) => isUuid(id))) {
    throw new RangeError('finishStorageSweep: invalid owner id');
  }
  await sql`
    select nett.finish_storage_sweep(${runId}, ${record.finishedAt}, ${sql.json(record.counts)},
                                     ${record.goneOwnerIds}::uuid[], ${record.capped})`.signal(opts.signal);
}

/**
 * The AI proposals' hourly sweep (docs/ai.md §6, §13.6; nett.ai_sweep_proposals, across owners):
 * deletes Explain proposals that expired and open proposals whose question is no longer open, and
 * clears a confirmed proposal's words, answers, model output and offer `clearAfterDays` after
 * Confirm (its drafts and ids stay). Counts only.
 */
export async function sweepAiProposals(
  sql: Sql | TxSql,
  run: { now: Date; clearAfterDays: number; ownerIds: readonly string[] | null },
): Promise<{ expired: number; orphaned: number; cleared: number }> {
  if (!Number.isInteger(run.clearAfterDays) || run.clearAfterDays < 1) {
    throw new RangeError('sweepAiProposals: clearAfterDays must be a whole number from 1');
  }
  if (run.ownerIds !== null && !run.ownerIds.every((id) => isUuid(id))) {
    throw new RangeError('sweepAiProposals: invalid owner id');
  }
  const owners = run.ownerIds === null ? null : [...run.ownerIds];
  const rows = await sql<{ expired: number; orphaned: number; cleared: number }[]>`
    select expired, orphaned, cleared
    from nett.ai_sweep_proposals(${run.now}, ${run.clearAfterDays}, ${owners}::uuid[])`;
  return rows[0] ?? { expired: 0, orphaned: 0, cleared: 0 };
}

// ---------------------------------------------------------------------------------------------
// Billing (docs/billing.md): the webhook's once-per-event record, the entitlement writers, and the
// hourly jobs' queries. Ids and RevenueCat's answer only; never a payload.

/** What an event id is when a delivery starts on it (nett.billing_event_begin, billing.md §5 step 3). */
export type BillingEventStart = 'new' | 'duplicate' | 'busy';

/** The parts of a webhook event Nett keeps: the id, the type and the environment. */
export interface BillingEventRecord {
  eventId: string;
  type: string;
  environment: 'production' | 'sandbox' | 'unknown';
}

/** Why an event was ignored: no id it names is a person, or the only one is the demo workspace. */
export type BillingIgnoreReason = 'not_a_person' | 'demo';

export async function beginBillingEvent(
  sql: Sql,
  event: BillingEventRecord,
  now: Date,
): Promise<BillingEventStart> {
  const [row] = await sql<{ start: BillingEventStart }[]>`
    select nett.billing_event_begin(${event.eventId}, ${event.type}, ${event.environment}, ${now}) as start`;
  const start = row?.start;
  if (start !== 'new' && start !== 'duplicate' && start !== 'busy') {
    throw new TypeError('beginBillingEvent: unexpected answer');
  }
  return start;
}

/**
 * A delivery's hold on an event: its id and, when known, when this delivery claimed it (the `now` it
 * passed to beginBillingEvent). With `claimedAt`, finishing or forgetting touches the event only
 * while it is still this delivery's: never a takeover's.
 */
export interface BillingEventClaim {
  eventId: string;
  claimedAt?: Date;
}

/** Finishes an event as applied, or ignored with a reason. False when it is no longer this delivery's. */
export async function finishBillingEvent(
  sql: Sql,
  claim: BillingEventClaim,
  outcome: { state: 'applied' } | { state: 'ignored'; reason: BillingIgnoreReason },
  now: Date,
): Promise<boolean> {
  const reason = outcome.state === 'ignored' ? outcome.reason : null;
  const [row] = await sql<{ finished: boolean }[]>`
    select nett.billing_event_finish(${claim.eventId}, ${outcome.state}, ${reason}, ${now},
                                     ${claim.claimedAt ?? null}) as finished`;
  return row?.finished === true;
}

/** Forgets an event still processing (and still this delivery's), so RevenueCat's retry does the work again. */
export async function forgetBillingEvent(sql: Sql, claim: BillingEventClaim): Promise<boolean> {
  const [row] = await sql<{ forgotten: boolean }[]>`
    select nett.billing_event_forget(${claim.eventId}, ${claim.claimedAt ?? null}) as forgotten`;
  return row?.forgotten === true;
}

/** Counts one failed RevenueCat read for the admin panel (nett.billing_daily). */
export async function recordBillingReadError(sql: Sql, at: Date): Promise<void> {
  await sql`select nett.billing_record_read_error(${at})`;
}

/** Of these lowercase user ids, the ones an auth user has, with whether each is the demo workspace. */
export async function billingSubjects(
  sql: Sql,
  ids: readonly string[],
): Promise<{ ownerId: string; isDemo: boolean }[]> {
  if (ids.length > 20) throw new RangeError('billingSubjects: at most 20 ids');
  if (!ids.every((id) => isUuid(id))) throw new RangeError('billingSubjects: invalid user id');
  if (ids.length === 0) return [];
  const rows = await sql<{ owner_id: string; is_demo: boolean }[]>`
    select owner_id, is_demo from nett.billing_subjects(${[...ids]}::uuid[])`;
  return rows.map((r) => ({ ownerId: r.owner_id, isDemo: r.is_demo }));
}

/**
 * What writing an entitlement did: `changed`; `unchanged` (the same row, or a read older than the
 * stored one, D-164); `gone` (no such owner any more, or the demo workspace: nobody Nett writes for).
 */
export type EntitlementWrite = 'changed' | 'unchanged' | 'gone';

async function entitlementChanged(
  sql: Sql,
  ownerId: string,
  entitlement: StoreEntitlement | null,
  refreshedAt: Date,
): Promise<boolean> {
  if (entitlement === null) {
    const [row] = await sql<{ changed: boolean }[]>`
      select nett.billing_entitlement_absent(${ownerId}, ${refreshedAt}) as changed`;
    return row?.changed === true;
  }
  const e = entitlement;
  const [row] = await sql<{ changed: boolean }[]>`
    select nett.billing_replace_entitlement(${ownerId}, ${e.active}, ${e.periodType}, ${e.store},
      ${e.environment}, ${e.productId}, ${e.expiresAt}, ${e.willRenew}, ${e.billingIssue},
      ${refreshedAt}) as changed`;
  return row?.changed === true;
}

/**
 * Replaces the owner's `nett` row from RevenueCat's answer read at `refreshedAt`
 * (nett.billing_replace_entitlement), or, when RevenueCat knows no `nett` entitlement for them
 * (null), marks a row they have inactive (nett.billing_entitlement_absent).
 */
export async function writeEntitlement(
  sql: Sql,
  ownerId: string,
  entitlement: StoreEntitlement | null,
  refreshedAt: Date,
): Promise<EntitlementWrite> {
  if (!isUuid(ownerId)) throw new RangeError('writeEntitlement: invalid owner id');
  try {
    return (await entitlementChanged(sql, ownerId, entitlement, refreshedAt)) ? 'changed' : 'unchanged';
  } catch (error) {
    const state = sqlState(error);
    // The account went (23503) or is the demo workspace (42501) since the caller looked.
    if (state === '23503' || state === '42501') return 'gone';
    throw error;
  }
}

/** Owners whose row says active and renewing but whose expiry has passed (nett.billing_missed_renewals). */
export async function listMissedRenewals(sql: Sql, now: Date, limit: number): Promise<string[]> {
  const rows = await sql<{ owner_id: string }[]>`
    select owner_id from nett.billing_missed_renewals(${now}, ${limit}) as owner_id`;
  return rows.map((r) => r.owner_id);
}

/** Deletes webhook events and daily counters from before `before`. How many events went. */
export async function pruneBilling(sql: Sql, before: Date): Promise<number> {
  const [row] = await sql<{ pruned: number }[]>`select nett.billing_prune(${before}) as pruned`;
  return row?.pruned ?? 0;
}

// ---------------------------------------------------------------------------------------------
// The hourly jobs (D-180): a run record per job, and the deletion follow-up queue.

/** Starts a run of one job: its id, or null while a run of the same job is still going. */
export async function beginJobRun(sql: Sql, job: string, startedAt: Date): Promise<string | null> {
  const [row] = await sql<{ id: string | null }[]>`select nett.begin_job_run(${job}, ${startedAt}) as id`;
  return row?.id ?? null;
}

/** Finishes a run's record: outcome, counts (numbers only) and an error code. */
export async function finishJobRun(
  sql: Sql,
  runId: string,
  run: {
    finishedAt: Date;
    outcome: 'ok' | 'error' | 'skipped';
    counts: Record<string, number>;
    error: string | null;
  },
): Promise<void> {
  if (!isUuid(runId)) throw new RangeError('finishJobRun: invalid run id');
  await sql`
    select nett.finish_job_run(${runId}, ${run.finishedAt}, ${run.outcome}, ${sql.json(run.counts)},
                               ${run.error})`;
}

/** What a deletion leaves to clean up at a vendor (D-180). Resend's is not built yet. */
export type DeletionFollowupKind = 'revenuecat_customer' | 'resend_contact' | 'apple_token';

/** Queues one follow-up (nett.queue_deletion_followup): queuing again starts the row over (created_at, attempts and given_up_at reset). */
export async function queueDeletionFollowup(
  sql: Sql,
  followup: { kind: DeletionFollowupKind; subject: string },
  now: Date,
  opts: { signal?: AbortSignal } = {},
): Promise<void> {
  await sql`
    select nett.queue_deletion_followup(${followup.kind}, ${followup.subject}, ${now})`.signal(opts.signal);
}

export interface ClaimedFollowup {
  subject: string;
  createdAt: Date;
  /** Failed tries so far. */
  attempts: number;
}

/** Claims up to `limit` due follow-ups of one kind, each leased for 15 minutes. */
export async function claimDeletionFollowups(
  sql: Sql,
  kind: DeletionFollowupKind,
  now: Date,
  limit: number,
): Promise<ClaimedFollowup[]> {
  const rows = await sql<{ subject: string; created_at: Date; attempts: number }[]>`
    select subject, created_at, attempts from nett.claim_deletion_followups(${kind}, ${now}, ${limit})`;
  return rows.map((r) => ({ subject: r.subject, createdAt: r.created_at, attempts: r.attempts }));
}

/** The follow-up is done: the row goes. */
export async function finishDeletionFollowup(
  sql: Sql,
  kind: DeletionFollowupKind,
  subject: string,
): Promise<void> {
  await sql`select nett.finish_deletion_followup(${kind}, ${subject})`;
}

/**
 * A follow-up as a job claimed it. With `createdAt` (the claimed row's), deferring or giving up
 * changes only that row: one queued again meanwhile is left to start over.
 */
export interface FollowupRef {
  kind: DeletionFollowupKind;
  subject: string;
  createdAt?: Date;
}

/** Due again at `nextAttemptAt`: with `error`, a failed try (counted); without, a skip. */
export async function deferDeletionFollowup(
  sql: Sql,
  followup: FollowupRef,
  nextAttemptAt: Date,
  error: string | null,
): Promise<void> {
  await sql`
    select nett.defer_deletion_followup(${followup.kind}, ${followup.subject}, ${nextAttemptAt}, ${error},
                                        ${followup.createdAt ?? null})`;
}

/** Gives the follow-up up (7 days without success): kept and counted for an operator. */
export async function giveUpDeletionFollowup(
  sql: Sql,
  followup: FollowupRef,
  now: Date,
  error: string | null,
): Promise<void> {
  await sql`
    select nett.give_up_deletion_followup(${followup.kind}, ${followup.subject}, ${now}, ${error},
                                          ${followup.createdAt ?? null})`;
}

// ---------------------------------------------------------------------------------------------
// Sign in with Apple (docs/sign-in-providers.md §4, D-186): sealed refresh tokens, written and read
// on the system path only.

/** A sealed Apple refresh token as kept: whose, for which client id, and the envelope. */
export interface KeptAppleToken {
  ownerId: string;
  clientId: string;
  envelope: string;
}

/**
 * Keeps the owner's sealed Apple refresh token for one client id, replacing the one kept before
 * (nett.keep_apple_token). Throws for an owner that does not exist (23503).
 */
export async function keepAppleToken(sql: Sql, token: KeptAppleToken, now: Date): Promise<void> {
  if (!isUuid(token.ownerId)) throw new RangeError('keepAppleToken: invalid owner id');
  await sql`
    select nett.keep_apple_token(${token.ownerId}, ${token.clientId}, ${token.envelope}, ${now})`;
}

/**
 * Before the auth user is deleted: queues an `apple_token` follow-up for every token the owner kept
 * (nett.queue_apple_token_followups), and returns how many. `signal` withdraws the query.
 */
export async function queueAppleTokenFollowups(
  sql: Sql,
  ownerId: string,
  now: Date,
  opts: { signal?: AbortSignal } = {},
): Promise<number> {
  if (!isUuid(ownerId)) throw new RangeError('queueAppleTokenFollowups: invalid owner id');
  const [row] = await sql<{ queued: number }[]>`
    select nett.queue_apple_token_followups(${ownerId}, ${now}) as queued`.signal(opts.signal);
  return row?.queued ?? 0;
}
