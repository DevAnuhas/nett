/**
 * Memory proposals (docs/ai.md §7, D-122): a remembered split, pre-filled as a proposal on each open
 * question whose payment is to the fact's merchant. Deterministic, no model, source `memory`, no
 * expiry: it lives while its question is open, and Confirm's stale check guards it.
 *
 * Made on writes only, never on reads:
 * - Remember saves a fact with a split: pre-fill the matching questions already locked;
 * - a write posts or changes a payment (engine/hooks.ts afterPosted): `refreshMemoryProposals`
 *   pre-fills new questions, rebuilds an open proposal with a new version, or removes it when the
 *   split no longer applies.
 * A card shows a memory proposal only while its fingerprint still matches (memory-cards.ts), so
 * between those writes nothing stale is offered either.
 */
import { allocate } from '@nett/core/money.ts';
import type { ProposalDraft } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { loadPlaces } from '../engine/places.ts';
import type { Places } from '../engine/places.ts';
import { loadSnapshots, moneySide } from '../engine/reclassify.ts';
import type { TxnSnapshot } from '../engine/reclassify.ts';
import { buildDrafts } from './drafts.ts';
import { EXPLAINABLE_KINDS, merchantIdentity, wholeIsOpen } from './explain-subject.ts';
import { splitOrNull } from './memory.ts';
import { asJson, sameJson } from './proposals.ts';
import { currentFingerprint } from './subject.ts';

interface OpenQuestion {
  id: string;
  transaction_id: string;
}

interface SplitFact {
  id: string;
  merchant_key: string;
  split: unknown;
}

/** The drafts a remembered split pre-fills on this payment, or null when it can't (yet) apply. */
function memoryDrafts(fact: SplitFact, txn: TxnSnapshot, places: Places): ProposalDraft[] | null {
  if (txn.state === 'void') return null;
  const side = moneySide(txn);
  if (side.amount >= 0 || !wholeIsOpen(txn)) return null;
  const split = splitOrNull(fact.split);
  if (split === null) return null;
  const category = places.byId.get(split.categoryId);
  if (category?.kind !== 'expense' || category.archived) return null;
  const people = split.shares.map((s) => places.byId.get(s.personId));
  if (people.some((p) => p?.kind !== 'person' || p.archived)) return null;
  const total = -side.amount;
  const [myMinor = 0, ...parts] = allocate(total, [split.myWeight, ...split.shares.map((s) => s.weight)]);
  const shares = split.shares.flatMap((s, i) => {
    const person = places.byId.get(s.personId);
    const amount = parts[i] ?? 0;
    return person === undefined || amount === 0
      ? []
      : [
          {
            person: { kind: 'existing' as const, personId: person.id, name: person.name },
            amountMinor: amount,
            relation: 'owes' as const,
            settlement: null,
          },
        ];
  });
  return buildDrafts({
    currency: side.currency,
    payment: {
      transactionId: txn.id,
      date: txn.purchaseDate,
      description: txn.description,
      totalMinor: total,
    },
    category: { id: category.id, name: category.name },
    myMinor,
    shares,
    newPeople: [],
    cash: null,
  });
}

interface ExistingRow {
  id: string;
  question_id: string;
  memory_fact_id: string | null;
  drafts: ProposalDraft[];
  subject_fingerprint: string;
}

/** Keep the question before the fact in lock order. A concurrent writer can finish its own work. */
async function lockUnchangedSplit(ctx: Ctx, questionId: string, fact: SplitFact): Promise<boolean> {
  const [question] = await ctx.tx<{ id: string }[]>`
    select id from nett.questions where id = ${questionId} and status = 'open' for share skip locked`;
  if (question === undefined) return false;
  // Some posting hooks already hold proposal locks. Never wait on a fact while holding one.
  const [row] = await ctx.tx<{ id: string }[]>`
    select id from nett.memory_facts
    where id = ${fact.id} and merchant_key = ${fact.merchant_key} and split = ${asJson(ctx, fact.split)}::jsonb
    for share skip locked`;
  return row !== undefined;
}

/** Inserts, updates (a new version) or leaves the question's open memory proposal. */
async function upsert(
  ctx: Ctx,
  question: OpenQuestion,
  made: { factId: string; drafts: ProposalDraft[]; fingerprint: string },
  existing: ExistingRow | undefined,
): Promise<void> {
  if (existing === undefined) {
    await ctx.tx`
      insert into nett.ai_proposals (question_id, transaction_id, source, memory_fact_id, version, status, drafts,
                                     subject_fingerprint, created_at, updated_at)
      values (${question.id}, ${question.transaction_id}, 'memory', ${made.factId}, 1, 'open',
              ${asJson(ctx, made.drafts)}, ${made.fingerprint}, ${ctx.now}, ${ctx.now})
      on conflict (owner_id, question_id, source) where status = 'open' do nothing`;
    return;
  }
  const same =
    existing.memory_fact_id === made.factId &&
    existing.subject_fingerprint === made.fingerprint &&
    sameJson(existing.drafts, made.drafts);
  if (same) return;
  const factChange =
    existing.memory_fact_id === made.factId ? ctx.tx`` : ctx.tx`memory_fact_id = ${made.factId},`;
  await ctx.tx`
    update nett.ai_proposals set ${factChange} version = version + 1,
      drafts = ${asJson(ctx, made.drafts)}, subject_fingerprint = ${made.fingerprint}, updated_at = ${ctx.now}
    where id = ${existing.id} and status = 'open' and memory_fact_id is not distinct from ${existing.memory_fact_id}::uuid`;
}

/** The given classify questions that are still open, with their payments. */
async function openQuestions(ctx: Ctx, questionIds: readonly string[]): Promise<OpenQuestion[]> {
  return ctx.tx<OpenQuestion[]>`
    select id, transaction_id from nett.questions
    where status = 'open' and transaction_id is not null and kind = any(${[...EXPLAINABLE_KINDS]}::text[])
      and id = any(${[...questionIds]}::uuid[])
    order by id`;
}

/**
 * Makes or refreshes memory proposals on the given open questions, optionally only for one fact's
 * merchant. A question whose payment no fact's split applies to loses its open memory proposal.
 * Returns how many open memory proposals the questions have afterwards.
 */
export async function proposeFromMemory(
  ctx: Ctx,
  target: { questionIds: readonly string[]; factId?: string },
): Promise<number> {
  const { questionIds } = target;
  if (questionIds.length === 0) return 0;
  const questions = await openQuestions(ctx, questionIds);
  if (questions.length === 0) return 0;
  const places = await loadPlaces(ctx);
  const txns = await loadSnapshots(
    ctx,
    places,
    questions.map((q) => q.transaction_id),
  );
  const keyOf = new Map(
    questions.map((q) => [q.id, merchantIdentity(txns.get(q.transaction_id)?.merchant ?? null)?.key ?? null]),
  );
  const keys = [...new Set([...keyOf.values()].filter((k): k is string => k !== null))];
  const factId = target.factId ?? null;
  const facts = await ctx.tx<SplitFact[]>`
    select id, merchant_key, split from nett.memory_facts
    where split is not null and merchant_key = any(${keys}::text[])
      and (${factId}::uuid is null or id = ${factId}::uuid)`;
  const factFor = new Map(facts.map((f) => [f.merchant_key, f]));
  const relevant = factId === null ? questions : questions.filter((q) => factFor.has(keyOf.get(q.id) ?? ''));
  const existing = await ctx.tx<ExistingRow[]>`
    select id, question_id, memory_fact_id, drafts, subject_fingerprint from nett.ai_proposals
    where source = 'memory' and status = 'open' and question_id = any(${relevant.map((q) => q.id)}::uuid[])`;
  const existingFor = new Map(existing.map((e) => [e.question_id, e]));
  let open = 0;
  for (const question of relevant) {
    const txn = txns.get(question.transaction_id);
    const fact = factFor.get(keyOf.get(question.id) ?? '');
    const drafts = txn === undefined || fact === undefined ? null : memoryDrafts(fact, txn, places);
    const current = existingFor.get(question.id);
    if (drafts === null || fact === undefined) {
      if (current !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- one question at a time, in id order
        await ctx.tx`delete from nett.ai_proposals where id = ${current.id}`;
      }
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- pin the split before writing a new reference
    if (current?.memory_fact_id !== fact.id && !(await lockUnchangedSplit(ctx, question.id, fact))) continue;
    // oxlint-disable-next-line no-await-in-loop -- see above
    const fingerprint = await currentFingerprint(ctx, drafts);
    // oxlint-disable-next-line no-await-in-loop -- see above
    await upsert(ctx, question, { factId: fact.id, drafts, fingerprint }, current);
    open += 1;
  }
  return open;
}

/** After a write, offer new remembered splits and refresh or remove existing open proposals. */
export async function refreshMemoryProposals(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  if (transactionIds.length === 0) return;
  const ids = [...transactionIds];
  const kinds = [...EXPLAINABLE_KINDS];
  const rows = await ctx.tx<{ id: string; eligible: boolean }[]>`
    select q.id, (q.status = 'open' and q.kind = any(${kinds}::text[])) as eligible
    from nett.questions q join (
      select p.question_id as id from nett.ai_proposals p
      where p.status = 'open' and p.source = 'memory' and p.transaction_id = any(${ids}::uuid[])
      union
      select id from nett.questions
      where status = 'open' and kind = any(${kinds}::text[]) and transaction_id = any(${ids}::uuid[])
        and exists (select 1 from nett.memory_facts where split is not null)
    ) affected on affected.id = q.id`;
  const closed = rows.filter((q) => !q.eligible).map((q) => q.id);
  if (closed.length > 0) {
    await ctx.tx`
      delete from nett.ai_proposals
      where source = 'memory' and status = 'open' and question_id = any(${closed}::uuid[])`;
  }
  await proposeFromMemory(ctx, { questionIds: rows.filter((q) => q.eligible).map((q) => q.id) });
}
