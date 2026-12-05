/**
 * What Nett remembers (docs/ai.md §7, §10; ai/memory.ts): list newest first with people and the
 * split's names, edit the words or the split (validated as a rule's split, ids checked against the
 * person's places), and delete idempotently (an unknown or another person's id changes nothing and
 * succeeds). Facts are inserted directly: Remember, which makes them, is phase B2's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteMemoryFact, listMemory, updateMemoryFact } from '../../../src/ai.ts';
import type { UpdateMemoryFactInput } from '../../../src/contracts-ai.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { evenSplit, insertFact, insertMemoryProposal, seedSubject } from './ai-kit.ts';
import type { AiSubject } from './ai-kit.ts';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const LATER = new Date('2026-12-05T11:00:00.000Z');

interface Owner {
  user: TestUser;
  s: AiSubject;
}

async function owner(label: string, users: TestUser[]): Promise<Owner> {
  const user = await createTestUser(label);
  users.push(user);
  return { user, s: await asUser(user, async (ctx) => seedSubject(ctx)) };
}

async function update(o: Owner, input: UpdateMemoryFactInput, now = LATER) {
  return asUser(o.user, async (ctx) => updateMemoryFact(ctx, input), { now });
}

/** 'ok', or the code a piece of work failed with. */
async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** 'ok', or the code and the words an edit was refused with. */
async function refusal(o: Owner, input: UpdateMemoryFactInput): Promise<string> {
  try {
    await update(o, input);
    return 'ok';
  } catch (error) {
    return `${codeOf(error)}: ${error instanceof Error ? error.message : ''}`;
  }
}

async function list(o: Owner) {
  return asUser(o.user, async (ctx) => listMemory(ctx));
}

async function factCount(factId: string): Promise<{ facts: number; people: number }> {
  const [row] = await testSql()<{ facts: number; people: number }[]>`
    select (select count(*)::int from nett.memory_facts where id = ${factId}) as facts,
           (select count(*)::int from nett.memory_fact_people where fact_id = ${factId}) as people`;
  return row ?? { facts: -1, people: -1 };
}

describe('listMemory', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('is empty for someone with no facts', async () => {
    const o = await owner('memory-empty', users);
    await expect(list(o)).resolves.toStrictEqual([]);
  });

  it('lists facts newest first, with their people, merchant, split names and source', async () => {
    const o = await owner('memory-list', users);
    const older = await asUser(o.user, async (ctx) =>
      insertFact(ctx, {
        fact: 'Kamal is a work friend.',
        merchant: null,
        people: [o.s.kamal],
        createdAt: new Date('2026-11-01T00:00:00Z'),
      }),
    );
    const newer = await asUser(o.user, async (ctx) =>
      insertFact(ctx, {
        split: { categoryId: o.s.eatingOut, myWeight: 2, shares: [{ personId: o.s.ama, weight: 1 }] },
        people: [o.s.ama],
        sourceTransaction: o.s.transaction,
        createdAt: new Date('2026-11-20T00:00:00Z'),
      }),
    );
    const facts = await list(o);
    expect(facts).toStrictEqual([
      {
        id: newer,
        fact: 'Sample Cafe lunches are split equally with Ama.',
        originalWords: 'Ama and I split lunch',
        merchant: { key: 'SAMPLE CAFE', label: 'Sample Cafe' },
        people: [{ personId: o.s.ama, name: 'Sample Ama' }],
        split: {
          category: { id: o.s.eatingOut, name: 'Eating out' },
          myWeight: 2,
          shares: [{ personId: o.s.ama, name: 'Sample Ama', weight: 1 }],
        },
        source: { transactionId: o.s.transaction, proposalId: null, date: '2026-11-20' },
        createdAt: '2026-11-20T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
      },
      {
        id: older,
        fact: 'Kamal is a work friend.',
        originalWords: 'Ama and I split lunch',
        merchant: null,
        people: [{ personId: o.s.kamal, name: 'Sample Kamal' }],
        split: null,
        source: { transactionId: null, proposalId: null, date: '2026-11-20' },
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ]);
  });

  it("never lists another person's facts", async () => {
    const a = await owner('memory-own-a', users);
    const b = await owner('memory-own-b', users);
    await asUser(a.user, async (ctx) => insertFact(ctx));
    await expect(list(b)).resolves.toStrictEqual([]);
  });

  it('shows a stored split that no longer names a category and people as no split', async () => {
    const o = await owner('memory-stale-split', users);
    // A category id that is a person, and a share that is a category: it could not pre-fill.
    const bad = { categoryId: o.s.ama, myWeight: 1, shares: [{ personId: o.s.eatingOut, weight: 1 }] };
    const id = await asUser(o.user, async (ctx) => insertFact(ctx, { split: bad }));
    const [fact] = await list(o);
    expect([fact?.id, fact?.split]).toStrictEqual([id, null]);
  });
});

describe('updateMemoryFact', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('changes the words, trimmed, and keeps what the person wrote', async () => {
    const o = await owner('memory-words', users);
    const id = await asUser(o.user, async (ctx) => insertFact(ctx), { now: NOW });
    const fact = await update(o, { factId: id, fact: '  Lunch at Sample Cafe is shared with Ama.  ' });
    expect([fact.fact, fact.originalWords, fact.updatedAt, fact.createdAt]).toStrictEqual([
      'Lunch at Sample Cafe is shared with Ama.',
      'Ama and I split lunch',
      LATER.toISOString(),
      NOW.toISOString(),
    ]);
  });

  it('refuses words that are empty or over 280 characters', async () => {
    const o = await owner('memory-words-length', users);
    const id = await asUser(o.user, async (ctx) => insertFact(ctx));
    expect([
      await refusal(o, { factId: id, fact: '   ' }),
      await refusal(o, { factId: id, fact: 'x'.repeat(281) }),
      await refusal(o, { factId: id, fact: 'x'.repeat(280) }),
    ]).toStrictEqual([
      'invalid_input: The fact is required',
      'invalid_input: The fact must be at most 280 characters',
      'ok',
    ]);
  });

  it('sets a split, linking its people, and clears it again with null', async () => {
    const o = await owner('memory-split', users);
    const id = await asUser(o.user, async (ctx) => insertFact(ctx));
    const split = {
      categoryId: o.s.eatingOut,
      myWeight: 1,
      shares: [
        { personId: o.s.ama, weight: 1 },
        { personId: o.s.kamal, weight: 2 },
      ],
    };
    const set = await update(o, { factId: id, split });
    const cleared = await update(o, { factId: id, split: null });
    expect({ set: [set.split, set.people], cleared: [cleared.split, cleared.people] }).toStrictEqual({
      set: [
        {
          category: { id: o.s.eatingOut, name: 'Eating out' },
          myWeight: 1,
          shares: [
            { personId: o.s.ama, name: 'Sample Ama', weight: 1 },
            { personId: o.s.kamal, name: 'Sample Kamal', weight: 2 },
          ],
        },
        [
          { personId: o.s.ama, name: 'Sample Ama' },
          { personId: o.s.kamal, name: 'Sample Kamal' },
        ],
      ],
      // The people stay: the fact is still about them; only the pre-fill is gone.
      cleared: [
        null,
        [
          { personId: o.s.ama, name: 'Sample Ama' },
          { personId: o.s.kamal, name: 'Sample Kamal' },
        ],
      ],
    });
  });

  it('refuses a split on a fact about no merchant, and a second split for one merchant', async () => {
    const o = await owner('memory-split-merchant', users);
    const plain = await asUser(o.user, async (ctx) => insertFact(ctx, { merchant: null }));
    await asUser(o.user, async (ctx) => insertFact(ctx, { split: evenSplit(o.s) }));
    const second = await asUser(o.user, async (ctx) => insertFact(ctx));
    expect([
      await refusal(o, { factId: plain, split: evenSplit(o.s) }),
      await refusal(o, { factId: second, split: evenSplit(o.s) }),
    ]).toStrictEqual([
      'invalid_input: A remembered split needs a merchant, and this fact is not about one.',
      // The refusal names the fact that holds the merchant's split (D-122).
      'invalid_input: Nett already remembers a split for Sample Cafe ("Sample Cafe lunches are split equally with Ama."). Change that one, or delete it first.',
    ]);
  });

  it("refuses a split naming an unknown or another person's place, a wrong kind, or an archived one", async () => {
    const o = await owner('memory-split-places', users);
    const other = await owner('memory-split-other', users);
    const id = await asUser(o.user, async (ctx) => insertFact(ctx));
    await testSql()`update nett.accounts set archived_at = now() where id = ${o.s.kamal}`;
    const withShare = (personId: string) => ({
      factId: id,
      split: { categoryId: o.s.eatingOut, myWeight: 1, shares: [{ personId, weight: 1 }] },
    });
    expect([
      await refusal(o, withShare(other.s.ama)),
      await refusal(o, withShare(crypto.randomUUID())),
      await refusal(o, withShare(o.s.eatingOut)),
      await refusal(o, withShare(o.s.kamal)),
      await refusal(o, {
        factId: id,
        split: { categoryId: other.s.eatingOut, myWeight: 1, shares: [{ personId: o.s.ama, weight: 1 }] },
      }),
      await refusal(o, {
        factId: id,
        split: { categoryId: o.s.ama, myWeight: 1, shares: [{ personId: o.s.ama, weight: 1 }] },
      }),
      await refusal(o, {
        factId: id,
        split: { categoryId: o.s.eatingOut, myWeight: 0, shares: [{ personId: o.s.ama, weight: 0 }] },
      }),
    ]).toStrictEqual([
      'invalid_input: The split names an unknown person.',
      'invalid_input: The split names an unknown person.',
      'invalid_input: Eating out is not a person.',
      'invalid_input: Sample Kamal is archived.',
      'invalid_input: The split names an unknown category.',
      'invalid_input: Sample Ama is not a category.',
      'invalid_input: at least one weight must be above zero',
    ]);
    // Nothing was written by any refusal.
    const [fact] = await list(o);
    expect(fact?.split).toBeNull();
  });

  it('refuses an empty change, and answers not_found for a missing, malformed or foreign fact', async () => {
    const o = await owner('memory-update-missing', users);
    const other = await owner('memory-update-foreign', users);
    const id = await asUser(o.user, async (ctx) => insertFact(ctx));
    const foreign = await asUser(other.user, async (ctx) => insertFact(ctx));
    const codes = await Promise.all(
      [
        { factId: id },
        { factId: crypto.randomUUID(), fact: 'A fact.' },
        { factId: 'not-an-id', fact: 'A fact.' },
        { factId: foreign, fact: 'Taken over.' },
      ].map(async (input) => outcomeOf(update(o, input))),
    );
    const [theirs] = await asUser(other.user, async (ctx) => listMemory(ctx));
    expect([codes, theirs?.fact]).toStrictEqual([
      ['invalid_input', 'not_found', 'not_found', 'not_found'],
      'Sample Cafe lunches are split equally with Ama.',
    ]);
  });

  it('drops the open pre-fills of a fact whose split changes, and keeps confirmed ones', async () => {
    const o = await owner('memory-prefill', users);
    const id = await asUser(o.user, async (ctx) => insertFact(ctx, { split: evenSplit(o.s) }));
    const open = await asUser(o.user, async (ctx) =>
      insertMemoryProposal(ctx, o.s, { factId: id, status: 'open' }),
    );
    const confirmed = await asUser(o.user, async (ctx) =>
      insertMemoryProposal(ctx, o.s, { factId: id, status: 'confirmed' }),
    );
    await update(o, { factId: id, fact: 'Words only: the pre-fill stays.' });
    const afterWords = await testSql()<
      { id: string }[]
    >`select id from nett.ai_proposals where memory_fact_id = ${id} order by id`;
    await update(o, { factId: id, split: { ...evenSplit(o.s), myWeight: 3 } });
    const afterSplit = await testSql()<
      { id: string }[]
    >`select id from nett.ai_proposals where memory_fact_id = ${id}`;
    expect([afterWords.map((r) => r.id).toSorted(), afterSplit.map((r) => r.id)]).toStrictEqual([
      [open, confirmed].toSorted(),
      [confirmed],
    ]);
  });
});

describe('deleteMemoryFact', () => {
  const users: TestUser[] = [];
  let o: Owner;
  let other: Owner;

  beforeAll(async () => {
    o = await owner('memory-delete', users);
    other = await owner('memory-delete-other', users);
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('deletes the fact, its people links and its open pre-fills; a confirmed proposal keeps without it', async () => {
    const id = await asUser(o.user, async (ctx) =>
      insertFact(ctx, { split: evenSplit(o.s), people: [o.s.ama] }),
    );
    const open = await asUser(o.user, async (ctx) =>
      insertMemoryProposal(ctx, o.s, { factId: id, status: 'open' }),
    );
    const confirmed = await asUser(o.user, async (ctx) =>
      insertMemoryProposal(ctx, o.s, { factId: id, status: 'confirmed' }),
    );
    await asUser(o.user, async (ctx) => deleteMemoryFact(ctx, { factId: id }));
    const proposals = await testSql()<{ id: string; memory_fact_id: string | null }[]>`
      select id, memory_fact_id from nett.ai_proposals where id = any(${[open, confirmed]}::uuid[])`;
    expect({ counts: await factCount(id), proposals: [...proposals] }).toStrictEqual({
      counts: { facts: 0, people: 0 },
      proposals: [{ id: confirmed, memory_fact_id: null }],
    });
  });

  it('succeeds and changes nothing for a deleted, unknown, malformed or foreign id', async () => {
    const mine = await asUser(o.user, async (ctx) => insertFact(ctx, { merchant: null }));
    const theirs = await asUser(other.user, async (ctx) =>
      insertFact(ctx, { merchant: null, people: [other.s.ama] }),
    );
    await asUser(o.user, async (ctx) => deleteMemoryFact(ctx, { factId: mine }));
    const outcomes = await Promise.all(
      [mine, crypto.randomUUID(), 'not-an-id', theirs, theirs.toUpperCase()].map(async (factId) =>
        outcomeOf(asUser(o.user, async (ctx) => deleteMemoryFact(ctx, { factId }))),
      ),
    );
    expect({ outcomes, theirs: await factCount(theirs) }).toStrictEqual({
      outcomes: ['ok', 'ok', 'ok', 'ok', 'ok'],
      theirs: { facts: 1, people: 1 },
    });
  });
});
