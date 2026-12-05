/**
 * What Nett remembers (docs/ai.md §7, §10; contracts-ai.ts MemoryFact): list, edit and delete the
 * person's facts. Facts are made by Remember after a Confirm (phase B2), so there is no create here.
 *
 * - A fact's people live in `memory_fact_people`, whose composite keys keep them the owner's own;
 *   readers join `kind = 'person'` as well.
 * - A remembered split is stored in the rule action's split shape (memory-split.ts). Its ids are
 *   checked when it is set (here) and again where it is used (the pre-fill, phase B2), as rule
 *   actions are. One whose category or people no longer read as the person's category and people
 *   (it cannot pre-fill) is shown as no split.
 * - Changing or clearing a split, and deleting a fact, removes the fact's open pre-fills (memory
 *   proposals): they would show the old split. Remember (B2) makes new ones on its next write.
 * - A merchant has at most one split. A stored split that no longer reads (shown as no split) never
 *   blocks a new one: setting a split clears it first, so what the person sees is what holds. A
 *   readable one blocks an edit, and the refusal names that fact; Remember replaces it (remember.ts).
 *
 * Every function runs in the caller's transaction, under RLS; callers audit them
 * (`app.update_memory_fact`, `app.delete_memory_fact`, `mcp.list_memory`, …), with the fact's id as
 * the target and no words in the detail.
 */
import type {
  DeleteMemoryFactInput,
  MemoryFact,
  RememberedSplit,
  RememberedSplitInput,
  UpdateMemoryFactInput,
} from '../contracts-ai.ts';
import type { AccountKind } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { NettError } from '../errors.ts';
import { isUuid, isoRequired, requireId, requireLabel } from '../platform/validate.ts';
import { parseRememberedSplit } from './memory-split.ts';

/** The fact's words: one line, as Remember writes them and as an edit may change them. */
export const MAX_FACT_LENGTH = 280;

interface FactRow {
  id: string;
  fact: string;
  original_words: string;
  merchant_key: string | null;
  merchant_label: string | null;
  split: unknown;
  source_transaction_id: string | null;
  source_proposal_id: string | null;
  source_date: string;
  created_at: Date;
  updated_at: Date;
  people: { personId: string; name: string }[];
}

interface PlaceRow {
  id: string;
  kind: AccountKind;
  name: string;
  archived: boolean;
}

/** The ids a stored split names, or none when it is not a split (it then reads as none). */
export function splitOrNull(stored: unknown): RememberedSplitInput | null {
  if (stored === null) return null;
  try {
    return parseRememberedSplit(stored);
  } catch {
    return null;
  }
}

function splitIds(split: RememberedSplitInput | null): string[] {
  return split === null ? [] : [split.categoryId, ...split.shares.map((s) => s.personId)];
}

async function placesById(ctx: Ctx, ids: readonly string[]): Promise<Map<string, PlaceRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ctx.tx<PlaceRow[]>`
    select id, kind, name, archived_at is not null as archived
    from nett.accounts where id = any(${[...new Set(ids)]}::uuid[])`;
  return new Map(rows.map((r) => [r.id, r]));
}

/** The split as the contract shows it, names included; null when it no longer resolves. */
function viewSplit(
  split: RememberedSplitInput | null,
  places: ReadonlyMap<string, PlaceRow>,
): RememberedSplit | null {
  if (split === null) return null;
  const category = places.get(split.categoryId);
  if (category?.kind !== 'expense') return null;
  const shares: RememberedSplit['shares'] = [];
  for (const s of split.shares) {
    const person = places.get(s.personId);
    if (person?.kind !== 'person') return null;
    shares.push({ personId: person.id, name: person.name, weight: s.weight });
  }
  return { category: { id: category.id, name: category.name }, myWeight: split.myWeight, shares };
}

function viewFact(row: FactRow, split: RememberedSplit | null): MemoryFact {
  return {
    id: row.id,
    fact: row.fact,
    originalWords: row.original_words,
    merchant:
      row.merchant_key === null || row.merchant_label === null
        ? null
        : { key: row.merchant_key, label: row.merchant_label },
    people: row.people,
    split,
    source: {
      transactionId: row.source_transaction_id,
      proposalId: row.source_proposal_id,
      date: row.source_date,
    },
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

/** Facts as the contract shows them, resolving every split's names in one query. */
async function viewFacts(ctx: Ctx, rows: readonly FactRow[]): Promise<MemoryFact[]> {
  const splits = rows.map((r) => splitOrNull(r.split));
  const places = await placesById(
    ctx,
    splits.flatMap((s) => splitIds(s)),
  );
  return rows.map((row, i) => viewFact(row, viewSplit(splits[i] ?? null, places)));
}

async function factRows(ctx: Ctx, factId: string | null): Promise<FactRow[]> {
  return ctx.tx<FactRow[]>`
    select f.id, f.fact, f.original_words, f.merchant_key, f.merchant_label, f.split,
           f.source_transaction_id, f.source_proposal_id, f.source_date::text as source_date,
           f.created_at, f.updated_at,
           coalesce((select json_agg(json_build_object('personId', a.id, 'name', a.name) order by a.name, a.id)
                     from nett.memory_fact_people p
                     join nett.accounts a on a.owner_id = p.owner_id and a.id = p.person_id and a.kind = 'person'
                     where p.fact_id = f.id), '[]'::json) as people
    from nett.memory_facts f
    where ${factId}::uuid is null or f.id = ${factId}::uuid
    order by f.created_at desc, f.id desc`;
}

/** One fact as the contract shows it, or not_found. */
export async function memoryFact(ctx: Ctx, factId: string): Promise<MemoryFact> {
  return one(await viewFacts(ctx, await factRows(ctx, factId)), 'fact');
}

/** Every fact the person has, newest first. */
export async function listMemory(ctx: Ctx): Promise<MemoryFact[]> {
  return viewFacts(ctx, await factRows(ctx, null));
}

/** The split's category and people are the person's own, of the right kind, and not archived. */
export async function checkSplitPlaces(ctx: Ctx, split: RememberedSplitInput): Promise<void> {
  const places = await placesById(ctx, splitIds(split));
  const expect = (id: string, kind: AccountKind, what: string): PlaceRow => {
    const place = places.get(id);
    if (place === undefined) throw new NettError('invalid_input', `The split names an unknown ${what}.`);
    if (place.kind !== kind) throw new NettError('invalid_input', `${place.name} is not a ${what}.`);
    if (place.archived) throw new NettError('invalid_input', `${place.name} is archived.`);
    return place;
  };
  expect(split.categoryId, 'expense', 'category');
  for (const s of split.shares) expect(s.personId, 'person', 'person');
}

function splitTaken(merchantLabel: string, blocking: { fact: string } | null): NettError {
  const which = blocking === null ? '' : ` ("${blocking.fact}")`;
  return new NettError(
    'invalid_input',
    `Nett already remembers a split for ${merchantLabel}${which}. Change that one, or delete it first.`,
  );
}

/** Postgres unique_violation: another fact took the merchant's split between the check and the write. */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === '23505';
}

interface LockedFact {
  merchant_key: string | null;
  merchant_label: string | null;
}

/** Another fact's split for the same merchant: readable (as the list shows it) or not. */
export interface MerchantSplit {
  id: string;
  fact: string;
  readable: boolean;
}

/** The other facts holding a split for this merchant (at most one, by the unique index), locked. */
export async function merchantSplits(
  ctx: Ctx,
  merchantKey: string,
  exceptFactId: string | null,
): Promise<MerchantSplit[]> {
  const rows = await ctx.tx<{ id: string; fact: string; split: unknown }[]>`
    select id, fact, split from nett.memory_facts
    where merchant_key = ${merchantKey} and split is not null
      and (${exceptFactId}::uuid is null or id <> ${exceptFactId}::uuid)
    order by id for update`;
  const splits = rows.map((r) => splitOrNull(r.split));
  const places = await placesById(
    ctx,
    splits.flatMap((s) => splitIds(s)),
  );
  return rows.map((r, i) => ({
    id: r.id,
    fact: r.fact,
    readable: viewSplit(splits[i] ?? null, places) !== null,
  }));
}

/** Clears a split that no longer reads (shown as none) and its open pre-fills. */
export async function clearUnreadableSplit(ctx: Ctx, factId: string): Promise<void> {
  await ctx.tx`update nett.memory_facts set split = null, updated_at = ${ctx.now} where id = ${factId}`;
  await ctx.tx`delete from nett.ai_proposals where memory_fact_id = ${factId} and status = 'open'`;
}

async function assertSplitFree(ctx: Ctx, factId: string, fact: LockedFact): Promise<void> {
  if (fact.merchant_key === null) return;
  for (const other of await merchantSplits(ctx, fact.merchant_key, factId)) {
    if (other.readable) throw splitTaken(fact.merchant_label ?? '', other);
    // oxlint-disable-next-line no-await-in-loop -- at most one, by the unique index
    await clearUnreadableSplit(ctx, other.id);
  }
}

async function writeFact(
  ctx: Ctx,
  factId: string,
  change: { fact: string | undefined; split: RememberedSplitInput | null | undefined },
  locked: LockedFact,
): Promise<void> {
  const setSplit = change.split !== undefined;
  try {
    await ctx.tx`
      update nett.memory_facts set
        fact = coalesce(${change.fact ?? null}, fact),
        split = case when ${setSplit} then ${change.split === undefined || change.split === null ? null : ctx.tx.json(change.split)}::jsonb else split end,
        updated_at = ${ctx.now}
      where id = ${factId}`;
  } catch (error) {
    if (isUniqueViolation(error)) throw splitTaken(locked.merchant_label ?? '', null);
    throw error;
  }
}

/**
 * Changes a fact's words, its split, or both (null makes it context only). A split needs a fact
 * about a merchant, and a merchant has at most one split. Unknown and other people's facts are
 * not_found. Setting a split links its people to the fact.
 */
export async function updateMemoryFact(ctx: Ctx, input: UpdateMemoryFactInput): Promise<MemoryFact> {
  const factId = requireId(input.factId, 'fact');
  const fact = input.fact === undefined ? undefined : requireLabel(input.fact, 'The fact', MAX_FACT_LENGTH);
  const split =
    input.split === undefined || input.split === null ? input.split : parseRememberedSplit(input.split);
  if (fact === undefined && split === undefined) {
    throw new NettError('invalid_input', 'Nothing to change: send the fact, the split or both.');
  }
  const locked = one(
    await ctx.tx<LockedFact[]>`
      select merchant_key, merchant_label from nett.memory_facts where id = ${factId} for update`,
    'fact',
  );
  if (split !== undefined && split !== null) {
    if (locked.merchant_key === null) {
      throw new NettError(
        'invalid_input',
        'A remembered split needs a merchant, and this fact is not about one.',
      );
    }
    await checkSplitPlaces(ctx, split);
    await assertSplitFree(ctx, factId, locked);
  }
  await writeFact(ctx, factId, { fact, split }, locked);
  if (split !== undefined) {
    if (split !== null) {
      const people = split.shares.map((s) => ({
        owner_id: ctx.userId,
        fact_id: factId,
        person_id: s.personId,
      }));
      await ctx.tx`
        insert into nett.memory_fact_people ${ctx.tx(people, 'owner_id', 'fact_id', 'person_id')}
        on conflict do nothing`;
    }
    await ctx.tx`delete from nett.ai_proposals where memory_fact_id = ${factId} and status = 'open'`;
  }
  return memoryFact(ctx, factId);
}

/**
 * Deletes a fact with its people links and its open pre-fills. Idempotent: a deleted fact, an
 * unknown id (a malformed one included) and another person's all change nothing and succeed, so
 * the answer never says which ids exist.
 */
export async function deleteMemoryFact(ctx: Ctx, input: DeleteMemoryFactInput): Promise<void> {
  if (!isUuid(input.factId)) return;
  const factId = input.factId.toLowerCase();
  // The fact before its pre-fills: the lock order every AI write takes (locks.ts).
  await ctx.tx`select id from nett.memory_facts where id = ${factId} for update`;
  await ctx.tx`delete from nett.ai_proposals where memory_fact_id = ${factId} and status = 'open'`;
  await ctx.tx`delete from nett.memory_facts where id = ${factId}`;
}
