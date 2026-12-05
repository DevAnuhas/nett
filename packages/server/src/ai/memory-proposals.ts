/**
 * Memory proposals (docs/ai.md §7, D-122): a remembered split, pre-filled as a proposal on each open
 * question whose payment is to the fact's merchant. Deterministic, no model, source `memory`, no
 * expiry: it lives while its question is open, and Confirm's stale check guards it.
 *
 * Made on writes only, never on reads:
 * - Remember saves a fact with a split: `proposeFromMemory(ctx, { factId })` for the matching
 *   questions already open;
 * - a write changes a payment (engine/hooks.ts afterPosted): `refreshMemoryProposals` rebuilds the
 *   payment's open memory proposals (a new version) or removes one that no longer applies, so a
 *   proposal Confirm would refuse as stale is not offered again under the same version;
 * - phase B3 calls `proposeFromMemory(ctx, { questionIds })` when it raises a question.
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
              ${asJson(ctx, made.drafts)}, ${made.fingerprint}, ${ctx.now}, ${ctx.now})`;
    return;
  }
  const same =
    existing.memory_fact_id === made.factId &&
    existing.subject_fingerprint === made.fingerprint &&
    sameJson(existing.drafts, made.drafts);
  if (same) return;
  await ctx.tx`
    update nett.ai_proposals set memory_fact_id = ${made.factId}, version = version + 1,
      drafts = ${asJson(ctx, made.drafts)}, subject_fingerprint = ${made.fingerprint}, updated_at = ${ctx.now}
    where id = ${existing.id}`;
}

/** The open classify questions, by id or all of them, with their payments. */
async function openQuestions(ctx: Ctx, questionIds: readonly string[] | null): Promise<OpenQuestion[]> {
  return ctx.tx<OpenQuestion[]>`
    select id, transaction_id from nett.questions
    where status = 'open' and transaction_id is not null and kind = any(${[...EXPLAINABLE_KINDS]}::text[])
      and (${questionIds === null} or id = any(${[...(questionIds ?? [])]}::uuid[]))
    order by id`;
}

/**
 * Makes or refreshes the memory proposals of open questions: those given, or every open question a
 * fact's merchant matches. A question whose payment no fact's split applies to loses its open memory
 * proposal. Returns how many open memory proposals the questions have afterwards.
 */
export async function proposeFromMemory(
  ctx: Ctx,
  target: { questionIds: readonly string[] } | { factId: string },
): Promise<number> {
  const questions = await openQuestions(ctx, 'questionIds' in target ? target.questionIds : null);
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
  const facts = await ctx.tx<SplitFact[]>`
    select id, merchant_key, split from nett.memory_facts
    where split is not null and merchant_key = any(${keys}::text[])
      and (${'factId' in target ? target.factId : null}::uuid is null or id = ${'factId' in target ? target.factId : null}::uuid)`;
  const factFor = new Map(facts.map((f) => [f.merchant_key, f]));
  const relevant =
    'factId' in target ? questions.filter((q) => factFor.has(keyOf.get(q.id) ?? '')) : questions;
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
    // oxlint-disable-next-line no-await-in-loop -- see above
    const fingerprint = await currentFingerprint(ctx, drafts);
    // oxlint-disable-next-line no-await-in-loop -- see above
    await upsert(ctx, question, { factId: fact.id, drafts, fingerprint }, current);
    open += 1;
  }
  return open;
}

/**
 * After a write changed these payments (engine/hooks.ts): rebuild their open memory proposals
 * against the payments as they are now, or remove those that no longer apply. Cheap when there are
 * none: one indexed lookup.
 */
export async function refreshMemoryProposals(ctx: Ctx, transactionIds: readonly string[]): Promise<void> {
  if (transactionIds.length === 0) return;
  const rows = await ctx.tx<{ question_id: string }[]>`
    select question_id from nett.ai_proposals
    where status = 'open' and source = 'memory' and transaction_id = any(${[...transactionIds]}::uuid[])`;
  if (rows.length === 0) return;
  const questionIds = rows.map((r) => r.question_id);
  const stillOpen = await openQuestions(ctx, questionIds);
  const closed = questionIds.filter((id) => !stillOpen.some((q) => q.id === id));
  if (closed.length > 0) {
    await ctx.tx`
      delete from nett.ai_proposals
      where source = 'memory' and status = 'open' and question_id = any(${closed}::uuid[])`;
  }
  await proposeFromMemory(ctx, { questionIds: stillOpen.map((q) => q.id) });
}
