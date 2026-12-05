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
 */
import type { RememberProposalInput, RememberResult, RememberedSplitInput } from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { NettError } from '../errors.ts';
import { checkSplitPlaces, memoryFact, merchantSplits } from './memory.ts';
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

/** The merchant's other split, replaced: the fact deleted with its links and open pre-fills. */
async function replaceSplit(ctx: Ctx, merchantKey: string): Promise<RememberResult['replaced']> {
  const [other] = await merchantSplits(ctx, merchantKey, null);
  if (other === undefined) return null;
  await ctx.tx`delete from nett.ai_proposals where memory_fact_id = ${other.id} and status = 'open'`;
  await ctx.tx`delete from nett.memory_facts where id = ${other.id}`;
  return { factId: other.id, fact: other.fact };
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

/** Remember: once; a repeat returns the fact it made. */
export async function rememberProposal(ctx: Ctx, input: RememberProposalInput): Promise<RememberResult> {
  const row = await proposalRow(ctx, input.proposalId, { lock: true });
  if (row === null) throw proposalNotFound();
  if (row.remembered_fact_id !== null) {
    return { ...(await memoryFact(ctx, row.remembered_fact_id)), replaced: null };
  }
  const { offer, words, before } = rememberable(row, ctx.now);
  const split = splitOf(offer, before);
  if (split !== null) await checkSplitPlaces(ctx, split);
  const people = await factPeople(ctx, [
    ...offer.people.map((p) => personId(p, before)),
    ...(split?.shares.map((s) => s.personId) ?? []),
  ]);
  const { merchant } = offer;
  const replaced = split !== null && merchant !== null ? await replaceSplit(ctx, merchant.key) : null;
  const sourceDate = sourceDateOf(row, ctx.now);
  const fact = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.memory_facts (fact, original_words, merchant_key, merchant_label, split,
                                     source_transaction_id, source_proposal_id, source_date, created_via,
                                     created_at, updated_at)
      values (${offer.fact}, ${words.slice(0, 1000)}, ${merchant?.key ?? null}, ${merchant?.label ?? null},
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
  if (split !== null) await proposeFromMemory(ctx, { factId: fact.id });
  return { ...(await memoryFact(ctx, fact.id)), replaced };
}
