/**
 * Remember (docs/ai.md §5.8, §7, D-122): saves a confirmed proposal's offer as a memory fact, once.
 *
 * - A repeat returns the same fact. Refused when the proposal is not confirmed (`not_confirmed`; an
 *   expired one is not found), was undone (`undone`), has no offer (`nothing_to_remember`, also once
 *   its words were cleared), or its fact was deleted since (`already_remembered`).
 * - New people are the ids Confirm created. A split is stored only through `parseRememberedSplit`
 *   and `checkSplitPlaces` (the person's own category and people, not archived), so no invalid split
 *   can be stored.
 * - One split per merchant: a merchant that already has one gets this one instead. The fact that held
 *   it is deleted, with its people links and open pre-fills, and the result names it (`replaced`).
 *   The new fact links only its own people: from "Ama and Kamal" to "Ama", Kamal is no longer
 *   linked to anything about this merchant.
 * - Then the memory proposals for the matching questions already open (memory-proposals.ts).
 * - Locks in the engine's order (locks.ts): the merchant's open payments and their questions, the
 *   merchant's facts, then the proposal. So Remember never deadlocks with a Confirm of the pre-fill
 *   it replaces.
 */
import type { RememberProposalInput, RememberResult, RememberedSplitInput } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { NettError } from '../errors.ts';
import { lockMerchantQuestions } from './locks.ts';
import { checkSplitPlaces, memoryFact, merchantSplits } from './memory.ts';
import type { MerchantSplit } from './memory.ts';
import { parseRememberedSplit } from './memory-split.ts';
import { proposeFromMemory } from './memory-proposals.ts';
import { expired, isExpired, proposalNotFound, proposalRow, refused } from './proposals.ts';
import type { BeforeState, ProposalRow } from './proposals.ts';
import { sourceOf } from '../engine/cash.ts';

type Offer = NonNullable<ProposalRow['remember_offer']>;

function personId(person: Offer['people'][number], before: BeforeState): string {
  if (person.kind === 'existing') return person.personId;
  const id = before.newPeople[person.key];
  if (id === undefined) {
    throw new NettError('invalid_input', `${person.name} was not added, so Nett can't remember them.`);
  }
  return id;
}

function splitOf(offer: Offer, before: BeforeState): RememberedSplitInput | null {
  if (offer.split === null) return null;
  return parseRememberedSplit({
    categoryId: offer.split.category.id,
    myWeight: offer.split.myWeight,
    shares: offer.split.shares.map((s) => ({ personId: personId(s.person, before), weight: s.weight })),
  });
}

/** The people a fact links: those it names, its split's included, each once, people only. */
async function factPeople(ctx: Ctx, ids: readonly string[]): Promise<string[]> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return [];
  const rows = await ctx.tx<{ id: string; name: string; kind: string; archived: boolean }[]>`
    select id, name, kind::text as kind, archived_at is not null as archived
    from nett.accounts where id = any(${wanted}::uuid[])`;
  for (const id of wanted) {
    const place = rows.find((r) => r.id === id);
    if (place === undefined || place.kind !== 'person') {
      throw new NettError('invalid_input', 'A person in this fact is no longer one of your people.');
    }
    if (place.archived) throw new NettError('invalid_input', `${place.name} is archived.`);
  }
  return wanted.toSorted();
}

/** The merchant's earlier splits (locked), replaced: each fact deleted with its links and open pre-fills. */
async function replaceSplits(
  ctx: Ctx,
  others: readonly MerchantSplit[],
): Promise<RememberResult['replaced']> {
  for (const other of others) {
    // oxlint-disable-next-line no-await-in-loop -- at most one, by the unique index
    await ctx.tx`delete from nett.ai_proposals where memory_fact_id = ${other.id} and status = 'open'`;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await ctx.tx`delete from nett.memory_facts where id = ${other.id}`;
  }
  const [first] = others;
  return first === undefined ? null : { factId: first.id, fact: first.fact };
}

/** What a proposal not yet remembered must have to be remembered now, or its refusal. */
function rememberable(row: ProposalRow, now: Date): { offer: Offer; words: string; before: BeforeState } {
  if (isExpired(row, now)) throw expired();
  if (row.status === 'open') throw refused('not_confirmed');
  if (row.status === 'undone') throw refused('undone');
  if (row.remembered_at !== null) throw refused('already_remembered');
  const { remember_offer: offer, before_state: before } = row;
  const [first] = row.turns;
  if (offer === null || first === undefined) throw refused('nothing_to_remember');
  if (before === null) throw new Error('a confirmed proposal without what Confirm created');
  return { offer, words: first.text, before };
}

/** The day the fact comes from: the payment's. */
function sourceDateOf(row: ProposalRow, now: Date): string {
  const payment = row.drafts.find((d) => d.kind === 'payment');
  return payment?.kind === 'payment' ? payment.date : now.toISOString().slice(0, 10);
}

/** The fact a repeat returns, or null when the proposal was never remembered. */
async function repeatOf(ctx: Ctx, row: ProposalRow): Promise<RememberResult | null> {
  if (row.remembered_fact_id === null) return null;
  return { ...(await memoryFact(ctx, row.remembered_fact_id)), replaced: null };
}

/**
 * The engine's lock order (locks.ts), before any proposal is touched: for a split, the merchant's
 * open payments and their questions, then the merchant's facts.
 */
async function lockMerchant(
  ctx: Ctx,
  peek: ProposalRow,
): Promise<{ questionIds: string[]; splits: MerchantSplit[] }> {
  const { offer, before } = rememberable(peek, ctx.now);
  if (splitOf(offer, before) === null || offer.merchant === null) return { questionIds: [], splits: [] };
  const questionIds = await lockMerchantQuestions(ctx, offer.merchant.key);
  const splits = await merchantSplits(ctx, offer.merchant.key, null);
  return { questionIds, splits };
}

/** Remember: once; a repeat returns the fact it made. */
export async function rememberProposal(ctx: Ctx, input: RememberProposalInput): Promise<RememberResult> {
  const peek = await proposalRow(ctx, input.proposalId);
  if (peek === null) throw proposalNotFound();
  const earlier = await repeatOf(ctx, peek);
  if (earlier !== null) return earlier;
  const { questionIds, splits } = await lockMerchant(ctx, peek);
  // Then the proposal itself, read again under its lock.
  const row = await proposalRow(ctx, peek.id, { lock: true });
  if (row === null) throw proposalNotFound();
  const raced = await repeatOf(ctx, row);
  if (raced !== null) return raced;
  const { offer, words, before } = rememberable(row, ctx.now);
  const split = splitOf(offer, before);
  if (split !== null) await checkSplitPlaces(ctx, split);
  const people = await factPeople(ctx, [
    ...offer.people.map((p) => personId(p, before)),
    ...(split?.shares.map((s) => s.personId) ?? []),
  ]);
  const replaced = split === null || offer.merchant === null ? null : await replaceSplits(ctx, splits);
  const sourceDate = sourceDateOf(row, ctx.now);
  const fact = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.memory_facts (fact, original_words, merchant_key, merchant_label, split,
                                     source_transaction_id, source_proposal_id, source_date, created_via,
                                     created_at, updated_at)
      values (${offer.fact}, ${words.slice(0, 1000)}, ${offer.merchant?.key ?? null}, ${offer.merchant?.label ?? null},
              ${split === null ? null : ctx.tx.json(split)}::jsonb, ${row.transaction_id}, ${row.id}, ${sourceDate},
              ${sourceOf(ctx) === 'agent' ? 'agent' : 'remember'}, ${ctx.now}, ${ctx.now})
      returning id`,
    'fact',
  );
  if (people.length > 0) {
    const links = people.map((person) => ({ owner_id: ctx.userId, fact_id: fact.id, person_id: person }));
    await ctx.tx`insert into nett.memory_fact_people ${ctx.tx(links, 'owner_id', 'fact_id', 'person_id')}`;
  }
  await ctx.tx`
    update nett.ai_proposals set remembered_fact_id = ${fact.id}, remembered_at = ${ctx.now}, updated_at = ${ctx.now}
    where id = ${row.id}`;
  if (split !== null) await proposeFromMemory(ctx, { questionIds, factId: fact.id });
  return { ...(await memoryFact(ctx, fact.id)), replaced };
}
