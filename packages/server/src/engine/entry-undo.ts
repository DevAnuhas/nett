/**
 * Undo of an entry just made (D-070): Add, Count cash, Settle up. Undo voids the entry through the
 * one void path (voidEntry), so it stays in history as void and nothing is ever deleted; it refuses
 * when the entry changed, was matched or was built on after the client got its version.
 */
import type { TxnKind, TxnState } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { UndoEntryInput, UndoEntryResult, UndoFlow } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { voidEntry } from './entry-edit.ts';
import { lockPlace } from './places.ts';
import { isUuid } from './rows.ts';
import type { EntryLine, EntryState } from './undo-check.ts';
import {
  entryVersionOf,
  flowMismatch,
  formatVersion,
  isUndoFlow,
  issuedFor,
  parseVersion,
  UNDO_REASONS,
  UNDO_REFUSALS,
  undoDecision,
} from './undo-check.ts';

/** The entry as Undo sees it, or null when the user has no such transaction (RLS). */
export async function loadEntryState(ctx: Ctx, transactionId: string): Promise<EntryState | null> {
  if (!isUuid(transactionId)) return null;
  const [txn] = await ctx.tx<
    { kind: TxnKind; state: TxnState; void_reason: string | null; updated_us: string }[]
  >`
    select kind, state, void_reason, (extract(epoch from updated_at) * 1000000)::bigint::text as updated_us
    from nett.transactions where id = ${transactionId}`;
  if (txn === undefined) return null;
  const lines = await ctx.tx<(EntryLine & { kind: string })[]>`
    select l.id, l.account_id as "accountId", l.amount_minor::text as "amountMinor", l.currency,
      l.clear_state as "clearState", l.statement_row_id as "statementRowId", a.kind
    from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
    where l.transaction_id = ${transactionId}`;
  const evidence = await ctx.tx<{ id: string; role: string; settled: boolean }[]>`
    select e.id, e.role, coalesce(o.parse->>'settledBy' = ${transactionId}::text, false) as settled
    from nett.evidence e left join nett.originals o on o.id = e.original_id
    where e.transaction_id = ${transactionId}`;
  const feed = await ctx.tx<{ link: string }[]>`
    select source_id::text || ':' || event_key as link from nett.bank_feed_events
    where transaction_id = ${transactionId}`;
  const links = await ctx.tx<{ id: string }[]>`
    select id from nett.transaction_links
    where from_transaction_id = ${transactionId} or to_transaction_id = ${transactionId}`;
  const questions = await ctx.tx<{ id: string; status: string }[]>`
    select id, status::text as status from nett.questions where transaction_id = ${transactionId}`;
  const [count] = await ctx.tx<{ id: string }[]>`
    select id from nett.cash_counts where transaction_id = ${transactionId}`;
  const cashPlaces = [...new Set(lines.filter((l) => l.kind === 'cash').map((l) => l.accountId))].toSorted();
  const counts = await ctx.tx<{ account_id: string; counts: number }[]>`
    select account_id, count(*)::int as counts from nett.cash_counts
    where account_id = any(${cashPlaces}::uuid[]) group by account_id`;
  return {
    kind: txn.kind,
    state: txn.state,
    voidReason: txn.void_reason,
    updatedAt: txn.updated_us,
    lines: lines.map((l) => ({
      id: l.id,
      accountId: l.accountId,
      amountMinor: l.amountMinor,
      currency: l.currency,
      clearState: l.clearState,
      statementRowId: l.statementRowId,
    })),
    evidence: evidence.map((e) =>
      e.settled ? { id: e.id, role: e.role, settled: true } : { id: e.id, role: e.role },
    ),
    feedLinks: feed.map((f) => f.link),
    linkIds: links.map((l) => l.id),
    questions,
    countId: count?.id ?? null,
    cashCounts: cashPlaces.map((accountId) => ({
      accountId,
      counts: counts.find((c) => c.account_id === accountId)?.counts ?? 0,
    })),
  };
}

/**
 * The version a client keeps to undo this entry (UndoTicket.version), issued for the flow that made
 * it; not_found when it is not the user's, invalid_input when the flow cannot be this entry's.
 */
export async function entryVersion(ctx: Ctx, transactionId: string, flow: UndoFlow): Promise<string> {
  const state = await loadEntryState(ctx, transactionId);
  if (state === null) throw new NettError('not_found', 'transaction not found');
  const mismatch = flowMismatch(state, flow);
  if (mismatch !== null) throw new NettError('invalid_input', mismatch);
  return formatVersion(await entryVersionOf(state, flow));
}

/**
 * Voids the entry with its flow's reason, or refuses (`conflict`, detail.refusal) when it is no
 * longer as the client last saw it. A repeated Undo of an entry it already voided changes nothing.
 *
 * Locks, in this order: the transaction row (`for update`), then the cash-count lock of each cash
 * place the entry moves money on, then (writing) its questions. Every writer that could change the
 * entry waits on one of the first two: an edit updates the row (a classify edit's new lines, by
 * their foreign key, wait on it first); an answer locks the row before its question; an SMS join and
 * a statement match lock their candidates' rows
 * when they read them (`loadPendingLines`); a cash count holds its place's lock. So whichever
 * commits first, the other sees it: Undo refuses, or the SMS / statement passes the voided entry by.
 * Undo takes no SMS-text, import or pay-cycle lock, and nothing that holds a cash-count lock waits
 * on a transaction row. The full order of every path is in D-070.
 */
export async function undoEntry(ctx: Ctx, input: UndoEntryInput): Promise<UndoEntryResult> {
  if (!isUndoFlow(input.flow)) throw new NettError('invalid_input', 'unknown undo');
  const reason = UNDO_REASONS[input.flow];
  const locked = isUuid(input.transactionId)
    ? await ctx.tx<{ id: string }[]>`
        select id from nett.transactions where id = ${input.transactionId} for update`
    : [];
  const first = locked.length === 0 ? null : await loadEntryState(ctx, input.transactionId);
  if (first === null) throw new NettError('not_found', 'transaction not found');
  const mismatch = flowMismatch(first, input.flow);
  if (mismatch !== null) throw new NettError('invalid_input', mismatch);
  for (const c of first.cashCounts) {
    // oxlint-disable-next-line no-await-in-loop -- one lock at a time, in the places' sorted order, so two Undos never deadlock
    await lockPlace(ctx, 'cash_count', c.accountId);
  }
  const state = (await loadEntryState(ctx, input.transactionId)) ?? first;
  const given = parseVersion(input.version);
  // A ticket made by one flow never undoes with another's reason (Add's "added by mistake" on a
  // settlement Settle up recorded): the version was issued for its flow.
  const issued = await issuedFor(state, given);
  if (issued !== null && issued !== input.flow) {
    throw new NettError('invalid_input', `this Undo was issued for ${issued}, not ${input.flow}`);
  }
  const decision = undoDecision(state, { current: await entryVersionOf(state, input.flow), given }, reason);
  if (decision.kind === 'refuse') {
    throw new NettError('conflict', UNDO_REFUSALS[decision.refusal], { refusal: decision.refusal });
  }
  if (decision.kind === 'already_undone') return { transactionId: input.transactionId, voided: false };
  await voidEntry(ctx, input.transactionId, reason);
  return { transactionId: input.transactionId, voided: true };
}
