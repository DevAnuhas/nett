/** A read-only proposal and atomic, owner-scoped feed receipt. Statement verification stays in imports.ts. */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import { NettError } from './errors.ts';
import type { Ctx } from './db.ts';
import { bankFeedBatch } from './bank-feed-input.ts';
import type { BankFeedApply, BankFeedBatch } from './bank-feed-input.ts';
import type { FeedDecision, FeedEvent, FeedLedgerLine } from './bank-feed-plan.ts';
import { loadPlaces, loadProfile, lockPlace } from './engine/places.ts';
import { FEED_MATCH_DAYS, planBankFeed, sourceEventKey } from './bank-feed-plan.ts';
import { checkFeedBalances, FEED_COUNTER_ROLES, writeFeedMovements } from './bank-feed-post.ts';
import { jsonValue, toInstant } from './engine/rows.ts';

const MAX_LEDGER_LINES = 1200;

interface FeedAnchor {
  import_id: string;
  as_of: string;
  balance_minor: number;
}

interface Receipt {
  status: 'applied';
  batchId: string;
  sourceId: string;
  accountId: string;
  captureId: string;
  captureHash: string;
  previewFingerprint: string;
  appliedAt: string;
  verifiedAsOf: string | null;
  coverage: BankFeedBatch['coverage'] & { verifiesBalance: false };
  rows: FeedDecision[];
}

interface Preview extends Omit<Receipt, 'status' | 'appliedAt'> {
  status: 'preview';
  statementAnchorMatches: boolean;
}

interface RecordedBatch {
  id: string;
  capture_hash: string;
  capability_hash: string;
  preview_fingerprint: string;
  receipt: Receipt;
}

function conflict(message: string): never {
  throw new NettError('conflict', message);
}

async function digest(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function ordered(input: BankFeedBatch): BankFeedBatch {
  // Schema order is stable even when an internal caller bypasses the MCP parser.
  const batch = bankFeedBatch.parse(input);
  return { ...batch, rows: batch.rows.toSorted((a, b) => a.occurrenceId.localeCompare(b.occurrenceId)) };
}

async function identity(ctx: Ctx, batch: BankFeedBatch, generation: string) {
  const { batchId: _batchId, ...capture } = batch;
  const [captureHash, capabilityHash] = await Promise.all([
    digest(capture),
    digest([ctx.userId, ctx.actor.type, generation, ctx.actor.scope ?? null]),
  ]);
  return { captureHash, capabilityHash };
}

async function recorded(ctx: Ctx, batch: BankFeedBatch, captureHash: string): Promise<RecordedBatch | null> {
  const rows = await ctx.tx<RecordedBatch[]>`
    select id, capture_hash, capability_hash, preview_fingerprint, receipt
    from nett.bank_feed_batches where id = ${batch.batchId}
      or (source_id = ${batch.sourceId} and capture_id = ${batch.captureId})`;
  const [row] = rows;
  if (row === undefined) return null;
  if (rows.length !== 1 || row.id !== batch.batchId || row.capture_hash !== captureHash) {
    return conflict(
      'This batch or capture was already recorded with a different identity or content. Read the batch status.',
    );
  }
  return row;
}

async function assertOwner(ctx: Ctx): Promise<void> {
  const [profile] = await ctx.tx<
    { is_demo: boolean }[]
  >`select is_demo from nett.profiles where owner_id = ${ctx.userId}`;
  if (profile?.is_demo !== false) {
    throw new NettError('permission_denied', 'Bank feeds are unavailable in this workspace.');
  }
}

async function evidence(ctx: Ctx, batch: BankFeedBatch, apply: boolean) {
  const booked = batch.rows.filter((row) => row.state === 'booked');
  const keys = booked.flatMap((row) => sourceEventKey(row) ?? []);
  const hints = booked.flatMap((row) => row.matchTransactionId ?? []);
  const [sources, anchors, events] = await Promise.all([
    ctx.tx<{ id: string; account_id: string }[]>`
      select id, account_id from nett.bank_feed_sources
      where id = ${batch.sourceId} or account_id = ${batch.accountId} order by id`,
    ctx.tx<FeedAnchor[]>`
      select c.import_id, c.as_of, c.balance_minor
      from nett.latest_checkpoints c join nett.statement_imports i
        on i.id = c.import_id and i.owner_id = c.owner_id and i.account_id = c.account_id
      where c.account_id = ${batch.accountId} and i.status = 'reconciled'`,
    ctx.tx<FeedEvent[]>`
      select event_key, facts, transaction_id from nett.bank_feed_events
      where source_id = ${batch.sourceId}
        and (event_key = any(${keys}::text[]) or transaction_id = any(${hints}::uuid[]))
      order by event_key`,
  ]);
  if (sources.some((source) => source.id !== batch.sourceId || source.account_id !== batch.accountId)) {
    return conflict(
      'The source is already mapped to a different account, or this account has another source.',
    );
  }
  const ledger = booked.length === 0 ? [] : await ledgerCandidates(ctx, batch, events, apply);
  return {
    source: sources[0] ?? null,
    anchor: anchors[0] ?? null,
    events,
    ledger: ledger.slice(0, MAX_LEDGER_LINES),
    candidateLimitExceeded: ledger.length > MAX_LEDGER_LINES,
  };
}

async function ledgerCandidates(
  ctx: Ctx,
  batch: BankFeedBatch,
  events: readonly FeedEvent[],
  apply: boolean,
) {
  const ids = [
    ...events.map((event) => event.transaction_id),
    ...batch.rows.map((row) => row.matchTransactionId),
  ].filter((id): id is string => id !== null && id !== undefined);
  const dates = [
    batch.coverage.from,
    batch.coverage.to,
    ...batch.rows
      .flatMap((row) =>
        row.state === 'booked' ? [row.purchaseDate, row.effectiveDate, row.bookingDate] : [],
      )
      .filter((date): date is string => date !== undefined),
  ].toSorted();
  const from = addDays(dates[0] ?? batch.coverage.from, -FEED_MATCH_DAYS);
  const to = addDays(dates.at(-1) ?? batch.coverage.to, FEED_MATCH_DAYS);
  return ctx.tx<FeedLedgerLine[]>`
    select l.id, l.transaction_id, l.account_id = ${batch.accountId} as on_account,
      l.amount_minor, l.currency, t.state, t.purchase_date, l.cleared_on, l.statement_row_id,
      t.updated_at::text as revision, t.description, e.event_key as feed_event_key
    from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
    join nett.accounts a on a.id = l.account_id
    left join nett.bank_feed_events e on e.source_id = ${batch.sourceId} and e.transaction_id = t.id
    where (a.id = ${batch.accountId} or a.system_role = 'unassigned_payment')
      and l.clear_state is distinct from 'opening'
      and (t.purchase_date between ${from} and ${to}
        or l.cleared_on between ${from} and ${to} or t.id = any(${ids}::uuid[]))
    order by l.id limit ${MAX_LEDGER_LINES + 1}
    ${apply ? ctx.tx`for share of l, t nowait` : ctx.tx``}`;
}

async function proposal(
  ctx: Ctx,
  batch: BankFeedBatch,
  input: Awaited<ReturnType<typeof identity>>,
  apply: boolean,
) {
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const place = places.get(batch.accountId);
  if (place.archived || place.currency === null || (place.kind !== 'bank' && place.kind !== 'credit_card')) {
    throw new NettError('invalid_input', 'Choose an active bank or credit card account in Nett.');
  }
  const snapshot = await evidence(ctx, batch, apply);
  const verifiedAsOf = snapshot.anchor?.as_of ?? null;
  const statementAnchorMatches =
    snapshot.anchor !== null && snapshot.anchor.import_id === batch.statementAnchorId;
  const planContext = {
    currency: place.currency,
    candidateLimitExceeded: snapshot.candidateLimitExceeded,
    today: dateInZone(ctx.now, profile.timeZone),
    trackFrom: profile.trackFrom,
    verifiedAsOf,
    ledger: snapshot.ledger,
    events: snapshot.events,
  };
  const { rows, balances } = await checkFeedBalances(ctx, {
    accountId: batch.accountId,
    places,
    rows: planBankFeed(batch, planContext),
    currency: place.currency,
  });
  const previewFingerprint = await digest([
    'nett-bank-feed-v1',
    batch.batchId,
    input,
    snapshot,
    planContext,
    balances,
    rows,
  ]);
  return { places, profile, rows, verifiedAsOf, statementAnchorMatches, previewFingerprint };
}

export async function previewBankFeed(ctx: Ctx, input: BankFeedBatch): Promise<Preview | Receipt> {
  await assertOwner(ctx);
  const batch = ordered(input);
  const key = await identity(ctx, batch, await capabilityGeneration(ctx, false));
  const existing = await recorded(ctx, batch, key.captureHash);
  if (existing !== null) return { ...existing.receipt };
  const plan = await proposal(ctx, batch, key, false);
  return {
    status: 'preview' as const,
    batchId: batch.batchId,
    sourceId: batch.sourceId,
    accountId: batch.accountId,
    captureId: batch.captureId,
    captureHash: key.captureHash,
    previewFingerprint: plan.previewFingerprint,
    verifiedAsOf: plan.verifiedAsOf,
    statementAnchorMatches: plan.statementAnchorMatches,
    coverage: { ...batch.coverage, verifiesBalance: false as const },
    rows: plan.rows,
  };
}

export async function applyBankFeed(ctx: Ctx, input: BankFeedApply): Promise<Receipt> {
  if (ctx.actor.scope !== 'read_write' || (ctx.actor.type !== 'agent_token' && ctx.actor.type !== 'oauth')) {
    throw new NettError('permission_denied', 'A read+write agent grant is required.');
  }
  // Auth user then profile, as for revocation and account deletion. Also serializes feed applies
  // with Start over, including a retry for a batch whose first response was lost.
  await ctx.tx`select nett.lock_access_revocation()`;
  const batch = ordered(input.batch);
  const key = await identity(ctx, batch, await capabilityGeneration(ctx, true));
  const replay = await recorded(ctx, batch, key.captureHash);
  if (replay !== null) {
    if (
      replay.capability_hash !== key.capabilityHash ||
      replay.preview_fingerprint !== input.previewFingerprint
    ) {
      return conflict('The batch was recorded under a different preview or grant. Read its status instead.');
    }
    return replay.receipt;
  }
  try {
    const [account] = await ctx.tx<
      { id: string }[]
    >`select id from nett.accounts where id = ${batch.accountId}`;
    if (account === undefined) throw new NettError('not_found', 'Account not found.');
    await lockPlace(ctx, 'import', batch.accountId);
    // The account locks fence new foreign-key references and anchor writes. Existing candidate
    // rows are read under share locks. If a competing owner write holds one, require a new preview.
    await ctx.tx`select id from nett.accounts
      where id = ${batch.accountId} or system_role = any(${['unassigned_payment', ...FEED_COUNTER_ROLES]}::text[])
      order by id for update nowait`;
    const plan = await proposal(ctx, batch, key, true);
    if (plan.previewFingerprint !== input.previewFingerprint) {
      return conflict('The preview is stale. Preview the same batch again.');
    }
    await ctx.tx`insert into nett.bank_feed_sources (id, account_id) values (${batch.sourceId}, ${batch.accountId})
      on conflict (owner_id, id) do nothing`;
    const rows = await writeFeedMovements(ctx, batch, plan);
    const receipt: Receipt = {
      status: 'applied',
      batchId: batch.batchId,
      sourceId: batch.sourceId,
      accountId: batch.accountId,
      captureId: batch.captureId,
      captureHash: key.captureHash,
      previewFingerprint: plan.previewFingerprint,
      appliedAt: ctx.now.toISOString(),
      verifiedAsOf: plan.verifiedAsOf,
      coverage: { ...batch.coverage, verifiesBalance: false },
      rows,
    };
    await ctx.tx`insert into nett.bank_feed_batches (id, source_id, capture_id, capture_hash,
      preview_fingerprint, capability_hash, receipt)
      values (${batch.batchId}, ${batch.sourceId}, ${batch.captureId}, ${key.captureHash},
        ${plan.previewFingerprint}, ${key.capabilityHash}, ${ctx.tx.json(jsonValue(receipt))})`;
    return receipt;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '55P03') {
      return conflict('The ledger is changing. Preview the same batch again.');
    }
    throw error;
  }
}

async function capabilityGeneration(ctx: Ctx, apply: boolean): Promise<string> {
  const lock = apply ? ctx.tx`for share` : ctx.tx``;
  const id = ctx.actor.id ?? null;
  const scope = ctx.actor.scope ?? null;
  const [grant] =
    ctx.actor.type === 'agent_token'
      ? await ctx.tx<{ generation: string }[]>`select id as generation from nett.agent_tokens
        where id = ${id} and scope = ${scope} and revoked_at is null
        and (expires_at is null or expires_at > clock_timestamp()) ${lock}`
      : await ctx.tx<{ generation: string }[]>`select feed_generation as generation from nett.oauth_grants
        where client_id = ${id} and scope = ${scope} and revoked_at is null ${lock}`;
  if (grant === undefined) {
    throw new NettError('permission_denied', 'The agent grant is no longer active.');
  }
  return grant.generation;
}

export async function getBankFeedStatus(
  ctx: Ctx,
  batchId: string,
): Promise<Receipt | { status: 'not_recorded'; batchId: string }> {
  const [row] = await ctx.tx<
    { receipt: Receipt }[]
  >`select receipt from nett.bank_feed_batches where id = ${batchId}`;
  return row?.receipt ?? { status: 'not_recorded' as const, batchId };
}

export async function listBankFeedHolds(
  ctx: Ctx,
  limit: number,
): Promise<
  {
    batchId: string;
    held: Pick<FeedDecision, 'occurrenceId' | 'reason'>[];
  }[]
> {
  const batches = await ctx.tx<{ id: string; rows: FeedDecision[] }[]>`
    select id, receipt->'rows' as rows from nett.bank_feed_batches
    where receipt->'rows' @> '[{"action":"hold"}]'::jsonb
    order by applied_at desc, id limit ${limit}`;
  return batches.map((batch) => ({
    batchId: batch.id,
    held: batch.rows.flatMap((row) =>
      row.action === 'hold' ? [{ occurrenceId: row.occurrenceId, reason: row.reason }] : [],
    ),
  }));
}

export async function listBankFeedSmsHolds(
  ctx: Ctx,
  limit: number,
): Promise<
  {
    originalId: string;
    accountId: string;
    receivedAt: string;
    reason: 'bank_feed_overlap';
  }[]
> {
  const rows = await ctx.tx<{ id: string; account_id: string; received_at: Date }[]>`
    select id, parse->>'accountId' as account_id, received_at from nett.originals
    where kind = 'sms' and status = 'unrouted' and parse->>'error' = 'bank_feed_overlap'
    order by received_at desc, id limit ${limit}`;
  return rows.map((row) => ({
    originalId: row.id,
    accountId: row.account_id,
    receivedAt: toInstant(row.received_at),
    reason: 'bank_feed_overlap' as const,
  }));
}
