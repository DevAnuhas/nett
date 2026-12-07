/**
 * The review queue (contracts-5 §A): groups first (one answer files each), then single questions,
 * and progress through the current backlog. listOpenQuestions keeps the one-by-one list.
 */
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import type {
  QuestionCard,
  QuestionGroup,
  ReviewProgress,
  ReviewQueue,
  RememberedSplitProposal,
  TransactionListItem,
} from '../contracts.ts';
import { loadPlaces } from './places.ts';
import type { Places } from './places.ts';
import {
  cardProposals,
  lockTransactions,
  preselectionOf,
  QUESTION_COLUMNS,
  questionCards,
} from './question-rows.ts';
import type { QuestionDbRow } from './question-rows.ts';
import { findGroup, groupLabel, groupQueue, parseGroupKey, queueSlots } from './review-groups.ts';
import type { GroupDraft, QueueEntry } from './review-groups.ts';
import { toInstant, toMinorOrNull } from './rows.ts';
import { backlogProgress } from './backlog.ts';
import { CLASSIFY_KINDS } from './rules.ts';
import { loadListItems } from './views.ts';

/** Evidence shown with a group: its newest members. */
const SAMPLE = 3;

async function openRows(ctx: Ctx, limit?: number): Promise<QuestionDbRow[]> {
  return ctx.tx.unsafe<QuestionDbRow[]>(
    `select ${QUESTION_COLUMNS} from nett.questions where status = 'open'
     order by urgent desc, created_at, id${limit === undefined ? '' : ' limit $1'}`,
    limit === undefined ? [] : [limit],
  );
}

/** The questions as the grouping needs them (purchase dates from their transactions). */
export async function queueEntries(ctx: Ctx, rows: readonly QuestionDbRow[]): Promise<QueueEntry[]> {
  const txnIds = rows.flatMap((r) => (r.transaction_id === null ? [] : [r.transaction_id]));
  const dated = await ctx.tx<{ id: string; purchase_date: string }[]>`
    select id, purchase_date::text as purchase_date from nett.transactions where id = any(${txnIds}::uuid[])`;
  const dates = new Map(dated.map((d) => [d.id, d.purchase_date]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    groupKey: r.group_key,
    currency: r.currency?.trim() ?? null,
    amountMinor: toMinorOrNull(r.amount_minor),
    purchaseDate: r.transaction_id === null ? null : (dates.get(r.transaction_id) ?? null),
    createdAt: toInstant(r.created_at),
  }));
}

/** The one-by-one list of open questions: urgent first, then oldest first. */
export async function openQuestionCards(ctx: Ctx, limit: number): Promise<QuestionCard[]> {
  const places = await loadPlaces(ctx);
  return questionCards(ctx, places, await openRows(ctx, limit));
}

function toGroup(
  draft: GroupDraft,
  rows: ReadonlyMap<string, QuestionDbRow>,
  items: Map<string, TransactionListItem>,
  proposals: ReadonlyMap<string, RememberedSplitProposal>,
): QuestionGroup {
  const [representative] = draft.members;
  const row = representative === undefined ? undefined : rows.get(representative.id);
  if (row === undefined) throw new Error('a group without its representative');
  const preselection = preselectionOf(row);
  const proposal = proposals.get(row.id) ?? null;
  return {
    key: draft.key,
    label: groupLabel(draft.baseKey),
    kind: draft.kind,
    count: draft.members.length,
    total: { minor: draft.total, currency: draft.currency },
    firstDate: draft.firstDate,
    lastDate: draft.lastDate,
    options: row.options,
    bestOptionId: row.best_option_id ?? row.options[0]?.id ?? 'other',
    representativeQuestionId: row.id,
    ...(preselection.provenance !== 'none' || proposal !== null ? { ai: { ...preselection, proposal } } : {}),
    sample: draft.members.slice(0, SAMPLE).flatMap((m) => {
      const txnId = rows.get(m.id)?.transaction_id ?? null;
      const item = txnId === null ? undefined : items.get(txnId);
      return item === undefined ? [] : [item];
    }),
  };
}

/**
 * "Teach Nett: <taught> of <total>" (backlog.ts): how many questions of each group were open over
 * time, from when each was raised and resolved, keyed as the queue groups them. Null without an
 * open group.
 */
async function progressOf(ctx: Ctx, groups: readonly GroupDraft[]): Promise<ReviewProgress | null> {
  if (groups.length === 0) return null;
  const kinds = [...CLASSIFY_KINDS];
  const rows = await ctx.tx<{ key: string; at: Date; delta: number }[]>`
    select key, at, sum(delta)::int as delta from (
      select group_key || '#' || kind::text || '#' || coalesce(btrim(currency), '') as key, created_at as at, 1 as delta
      from nett.questions where group_key is not null and kind::text = any(${kinds}::text[])
      union all
      select group_key || '#' || kind::text || '#' || coalesce(btrim(currency), ''), resolved_at, -1
      from nett.questions
      where group_key is not null and kind::text = any(${kinds}::text[]) and resolved_at is not null
    ) changes group by key, at`;
  return backlogProgress(rows.map((r) => ({ key: r.key, at: toInstant(r.at), delta: r.delta })));
}

async function sampleItems(
  ctx: Ctx,
  places: Places,
  groups: readonly GroupDraft[],
  rows: ReadonlyMap<string, QuestionDbRow>,
): Promise<Map<string, TransactionListItem>> {
  const ids = groups.flatMap((g) =>
    g.members.slice(0, SAMPLE).flatMap((m) => {
      const txnId = rows.get(m.id)?.transaction_id ?? null;
      return txnId === null ? [] : [txnId];
    }),
  );
  return loadListItems(ctx, places, ids);
}

/** Groups first (each answered at once), then singles; `limit` caps both, keeping slots for singles (queueSlots). */
export async function reviewQueue(ctx: Ctx, limit: number): Promise<ReviewQueue> {
  const [places, rows] = await Promise.all([loadPlaces(ctx), openRows(ctx)]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const { groups, singles } = groupQueue(await queueEntries(ctx, rows));
  const slots = queueSlots(groups.length, singles.length, limit);
  const shown = groups.slice(0, slots.groups);
  const singleRows = singles.slice(0, slots.singles).flatMap((e) => {
    const row = byId.get(e.id);
    return row === undefined ? [] : [row];
  });
  const [items, cards, progress, proposals] = await Promise.all([
    sampleItems(ctx, places, shown, byId),
    questionCards(ctx, places, singleRows),
    progressOf(ctx, groups),
    cardProposals(
      ctx,
      shown.flatMap((group) => group.members[0]?.id ?? []),
    ),
  ]);
  return { groups: shown.map((g) => toGroup(g, byId, items, proposals)), singles: cards, progress };
}

function groupProblem(problem: 'none' | 'too_few' | 'split'): NettError {
  if (problem === 'none') return new NettError('not_found', 'no open question in this group');
  return problem === 'too_few'
    ? new NettError('invalid_input', 'only one question is left in this group: answer it on its own')
    : new NettError('invalid_input', 'this group has changed: read the review queue again');
}

/**
 * The open members of a group, recomputed now and locked (answerGroup), newest (the
 * representative, whose options the queue showed) first. not_found when none is open;
 * invalid_input for a malformed key, a lone member, or a plain key that has split since.
 * Their transactions are locked first, in id order, then the questions: the order every writer of
 * a transaction and its questions uses. A member whose transaction was not among those
 * (it joined the group meanwhile) makes the group "changed": the queue is read again.
 */
export async function lockGroupMembers(ctx: Ctx, groupKey: string): Promise<QuestionDbRow[]> {
  const key = parseGroupKey(groupKey);
  if (key === null) throw new NettError('invalid_input', 'not a group key');
  const peek = await ctx.tx<{ transaction_id: string | null }[]>`
    select transaction_id from nett.questions where status = 'open' and group_key = ${key.base}`;
  const lockedTxns = await lockTransactions(
    ctx,
    peek.map((r) => r.transaction_id),
  );
  const rows = await ctx.tx.unsafe<QuestionDbRow[]>(
    `select ${QUESTION_COLUMNS} from nett.questions where status = 'open' and group_key = $1
     order by id for update`,
    [key.base],
  );
  if (rows.some((r) => r.transaction_id !== null && !lockedTxns.has(r.transaction_id))) {
    throw groupProblem('split');
  }
  const found = findGroup(key, await queueEntries(ctx, rows));
  if ('problem' in found) throw groupProblem(found.problem);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return found.group.members.flatMap((m) => {
    const row = byId.get(m.id);
    return row === undefined ? [] : [row];
  });
}
