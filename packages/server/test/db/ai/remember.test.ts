/**
 * Remember, memory proposals and the question card's AI fields against Postgres (docs/ai.md §5.8,
 * §7, §10.1; D-122): Remember once and each refusal, a merchant's split replaced (and its people
 * links), the unreadable-split rule, memory proposals made on Remember and on later writes, a card
 * that never offers a stale one, the stale words of a memory proposal, the hourly sweep, the
 * original words that never change, and Start over clearing it all. Every test makes its own owner.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { ai, entries, review, system, workspace } from '../../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import {
  aiUseCases,
  anotherBill,
  explainCaller,
  halfWithAma,
  minutesLater,
  NOW,
  scriptedModel,
  seedWorld,
  webActor,
} from './proposal-kit.ts';
import type { Script, World } from './proposal-kit.ts';

interface Owner {
  user: TestUser;
  world: World;
}

const WORDS = 'Ama owes me half of the hosting bill';

/** The message a refusal says, or nothing when the call went through. */
async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : '';
  }
  return '';
}

/** The NettError code and refusal a call was refused with. */
async function refusalOf(promise: Promise<unknown>): Promise<[string, unknown]> {
  try {
    await promise;
  } catch (error) {
    const detail: unknown =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'detail') : undefined;
    const refusal: unknown =
      typeof detail === 'object' && detail !== null ? Reflect.get(detail, 'refusal') : undefined;
    return [codeOf(error), refusal ?? null];
  }
  throw new TypeError('expected a refusal');
}

async function explainAndConfirm(o: Owner, script: Script = halfWithAma): Promise<string> {
  const { ports } = scriptedModel(script);
  const result = await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
    questionId: o.world.billQuestion,
    text: WORDS,
    now: NOW,
  });
  await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: result.proposalId }), {
    now: NOW,
  });
  return result.proposalId;
}

async function remember(o: Owner, proposalId: string) {
  return asUser(o.user, async (ctx) => ai.rememberProposal(ctx, { proposalId }), { now: minutesLater(2) });
}

async function card(o: Owner, questionId: string) {
  return asUser(o.user, async (ctx) => review.getQuestion(ctx, questionId), {
    readOnly: true,
    now: minutesLater(3),
  });
}

async function factsOf(o: Owner) {
  const rows = await testSql()<{ id: string; fact: string; people: string[] }[]>`
    select f.id, f.fact,
           coalesce(array_agg(p.person_id order by p.person_id) filter (where p.person_id is not null), '{}') as people
    from nett.memory_facts f left join nett.memory_fact_people p on p.fact_id = f.id
    where f.owner_id = ${o.user.userId} group by f.id order by f.created_at, f.id`;
  // Plain rows in a plain array (postgres.js answers with its own array class).
  return rows.map((r) => ({ id: r.id, fact: r.fact, people: [...r.people] }));
}

/**
 * A split stored straight into a fact, as an older Remember would have left it: its people linked,
 * and the split naming `splitPeople` (by default the same people; a place that is gone makes a split
 * that no longer reads).
 */
async function storedSplitFact(
  o: Owner,
  people: readonly string[],
  splitPeople: readonly string[] = people,
): Promise<string> {
  const split = {
    categoryId: o.world.subscriptions,
    myWeight: 1,
    shares: splitPeople.map((personId) => ({ personId, weight: 1 })),
  };
  const [row] = await testSql()<{ id: string }[]>`
    insert into nett.memory_facts (owner_id, fact, original_words, merchant_key, merchant_label, split, source_date, created_via)
    values (${o.user.userId}, 'Hosting is split with everyone.', 'split it with everyone', 'SAMPLE HOSTING', 'SAMPLE HOSTING',
            ${testSql().json(split)}, '2026-11-01', 'seed')
    returning id`;
  if (row === undefined) throw new TypeError('no fact');
  await testSql()`insert into nett.memory_fact_people (owner_id, fact_id, person_id)
                  select ${o.user.userId}, ${row.id}, unnest(${[...people]}::uuid[])`;
  return row.id;
}

/** Every column of a fact, with a value of its type for an update attempt. */
const FACT_COLUMN_VALUES: Readonly<Record<string, unknown>> = {
  fact: 'Edited words.',
  split: null,
  updated_at: '2026-12-01T00:00:00Z',
  original_words: 'edited',
  merchant_key: 'OTHER',
  merchant_label: 'OTHER',
  source_transaction_id: null,
  source_proposal_id: null,
  source_date: '2026-12-01',
  created_via: 'seed',
  created_at: '2026-12-01T00:00:00Z',
  id: '00000000-0000-4000-8000-000000000001',
  owner_id: '00000000-0000-4000-8000-000000000001',
};

/** The columns the owner may change (the migration's column-level grant). */
const EDITABLE: ReadonlySet<string> = new Set(['fact', 'split', 'updated_at']);

/** What an update of the column must end in: 'ok' for the three the owner may change, else 42501. */
function expectedUpdate(column: string): string {
  return EDITABLE.has(column) ? 'ok' : '42501';
}

/** Updates one column of a fact as the owner: 'ok', or the Postgres code that refused it. */
async function updateAs(o: Owner, factId: string, column: string, value: unknown): Promise<string> {
  try {
    await asUser(
      o.user,
      async (ctx) =>
        ctx.tx`update nett.memory_facts set ${ctx.tx({ [column]: value }, column)} where id = ${factId}`,
    );
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** Every AI owner table, by its short name and its full one. */
const AI_TABLES = {
  ai_calls: 'nett.ai_calls',
  ai_decisions: 'nett.ai_decisions',
  ai_jobs: 'nett.ai_jobs',
  ai_proposals: 'nett.ai_proposals',
  memory_facts: 'nett.memory_facts',
  memory_fact_people: 'nett.memory_fact_people',
} as const;

function zeroCounts(): Record<string, number> {
  return Object.fromEntries(Object.keys(AI_TABLES).map((t) => [t, 0]));
}

/** The owner's rows in every AI owner table. */
async function aiRowCounts(ownerId: string): Promise<Record<string, number>> {
  const counts = await Promise.all(
    Object.entries(AI_TABLES).map(async ([table, full]) => {
      const [row] = await testSql()<{ n: number }[]>`
        select count(*)::int as n from ${testSql()(full)} where owner_id = ${ownerId}`;
      return [table, row?.n ?? 0] as const;
    }),
  );
  return Object.fromEntries(counts);
}

/** A row in the AI tables B2 does not write (a category decision and its job), so every table has one. */
async function everyAiTable(o: Owner): Promise<void> {
  await testSql()`
    insert into nett.ai_decisions (owner_id, transaction_id, question_id, thresholds, threshold_version, outcome, unavailable_reason)
    values (${o.user.userId}, ${o.world.amaIn}, null, '{}', 'sample-1', 'unavailable', 'off')`;
  await testSql()`
    insert into nett.ai_jobs (owner_id, question_id, transaction_id)
    select ${o.user.userId}, id, transaction_id from nett.questions
    where owner_id = ${o.user.userId} and status = 'open' limit 1`;
}

describe('remember and memory proposals', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<Owner> {
    const user = await createTestUser(label);
    users.push(user);
    const world = await asUser(user, async (ctx) => seedWorld(ctx), { now: NOW });
    return { user, world };
  }

  describe('remember', () => {
    it('saves the offer once as a fact, and a repeat returns the same fact', async () => {
      const o = await owner('ai-remember');
      const proposalId = await explainAndConfirm(o);
      const first = await remember(o, proposalId);
      const again = await remember(o, proposalId);
      expect(first).toMatchObject({
        fact: 'Sample Hosting bills are split with Ama.',
        originalWords: WORDS,
        merchant: { key: 'SAMPLE HOSTING', label: 'SAMPLE HOSTING' },
        split: { myWeight: 1, shares: [{ personId: o.world.ama, weight: 1 }] },
        source: { transactionId: o.world.bill, proposalId, date: '2026-11-28' },
        replaced: null,
      });
      expect(again).toStrictEqual({ ...first, replaced: null });
    });

    it('refuses before Confirm, after Undo, with no offer, and once its fact was deleted', async () => {
      const o = await owner('ai-remember-refusals');
      const { ports } = scriptedModel((r) => ({ ...halfWithAma(r), remember: null }));
      const bare = await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: o.world.billQuestion,
        text: WORDS,
        now: NOW,
      });
      const early = await refusalOf(remember(o, bare.proposalId));
      await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: bare.proposalId }), {
        now: NOW,
      });
      const nothing = await refusalOf(remember(o, bare.proposalId));
      const o2 = await owner('ai-remember-undone');
      const undone = await explainAndConfirm(o2);
      await asUser(o2.user, async (ctx) => ai.undoProposal(ctx, { proposalId: undone, version: 1 }), {
        now: minutesLater(1),
      });
      const afterUndo = await refusalOf(remember(o2, undone));
      expect([early, nothing, afterUndo]).toStrictEqual([
        ['conflict', 'not_confirmed'],
        ['conflict', 'nothing_to_remember'],
        ['conflict', 'undone'],
      ]);
    });

    it('refuses already_remembered once the fact it made was deleted', async () => {
      const o = await owner('ai-remember-deleted');
      const proposalId = await explainAndConfirm(o);
      const fact = await remember(o, proposalId);
      await asUser(o.user, async (ctx) => ai.deleteMemoryFact(ctx, { factId: fact.id }));
      await expect(refusalOf(remember(o, proposalId))).resolves.toStrictEqual([
        'conflict',
        'already_remembered',
      ]);
    });

    it('keeps the fact through Undo of the proposal it came from', async () => {
      const o = await owner('ai-remember-stays');
      const proposalId = await explainAndConfirm(o);
      await remember(o, proposalId);
      await asUser(o.user, async (ctx) => ai.undoProposal(ctx, { proposalId, version: 1 }), {
        now: minutesLater(4),
      });
      await expect(factsOf(o)).resolves.toHaveLength(1);
    });

    it('replaces the merchant’s earlier split, says so, and links only the new fact’s people', async () => {
      const o = await owner('ai-remember-replace');
      const old = await storedSplitFact(o, [o.world.ama, o.world.kamal]);
      const proposalId = await explainAndConfirm(o);
      const saved = await remember(o, proposalId);
      expect(saved.replaced).toStrictEqual({ factId: old, fact: 'Hosting is split with everyone.' });
      await expect(factsOf(o)).resolves.toStrictEqual([
        { id: saved.id, fact: saved.fact, people: [o.world.ama] },
      ]);
    });
  });

  describe('what a split may name', () => {
    it('refuses a split whose category was archived since Confirm, and stores nothing', async () => {
      const o = await owner('ai-remember-archived');
      const proposalId = await explainAndConfirm(o);
      await testSql()`update nett.accounts set archived_at = now() where id = ${o.world.subscriptions}`;
      await expect(refusalOf(remember(o, proposalId))).resolves.toStrictEqual(['invalid_input', null]);
      await expect(factsOf(o)).resolves.toStrictEqual([]);
    });
  });

  describe('one split per merchant', () => {
    it('lets a stored split that no longer reads be replaced by an edit, as it shows as none', async () => {
      const o = await owner('ai-unreadable');
      // Its person is no longer one of the owner's places (an id that reads as nothing): no split shows.
      const stale = await storedSplitFact(o, [o.world.kamal], [crypto.randomUUID()]);
      const proposalId = await explainAndConfirm(o, (r) => ({
        ...halfWithAma(r),
        remember: { ...halfWithAma(r).remember!, split_method: 'none' },
      }));
      const fact = await remember(o, proposalId);
      const edited = await asUser(o.user, async (ctx) =>
        ai.updateMemoryFact(ctx, {
          factId: fact.id,
          split: {
            categoryId: o.world.subscriptions,
            myWeight: 1,
            shares: [{ personId: o.world.ama, weight: 1 }],
          },
        }),
      );
      const [cleared] = await testSql()<
        { split: unknown }[]
      >`select split from nett.memory_facts where id = ${stale}`;
      expect([edited.split?.shares.length, cleared?.split]).toStrictEqual([1, null]);
    });

    it('refuses an edit while another fact holds a readable split, naming that fact', async () => {
      const o = await owner('ai-blocking');
      await storedSplitFact(o, [o.world.kamal]);
      const proposalId = await explainAndConfirm(o, (r) => ({
        ...halfWithAma(r),
        remember: { ...halfWithAma(r).remember!, split_method: 'none' },
      }));
      const fact = await remember(o, proposalId);
      const refused = await messageOf(
        asUser(o.user, async (ctx) =>
          ai.updateMemoryFact(ctx, {
            factId: fact.id,
            split: {
              categoryId: o.world.subscriptions,
              myWeight: 1,
              shares: [{ personId: o.world.ama, weight: 1 }],
            },
          }),
        ),
      );
      expect(refused).toContain('("Hosting is split with everyone.")');
    });
  });

  describe('memory proposals', () => {
    it('are made on Remember for the merchant’s open questions, and shown on their cards', async () => {
      const o = await owner('ai-memory-made');
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      const elsewhere = await asUser(o.user, async (ctx) => anotherBill(ctx, { merchant: 'SAMPLE BAKERY' }), {
        now: NOW,
      });
      const proposalId = await explainAndConfirm(o);
      const fact = await remember(o, proposalId);
      const shown = await card(o, next.question);
      const other = await card(o, elsewhere.question);
      expect(shown.proposal).toMatchObject({ factId: fact.id, fact: fact.fact, version: 1 });
      expect(shown.proposal?.preview[0]).toMatchObject({
        kind: 'payment',
        total: { minor: 600_000 },
        myShare: { amount: { minor: 300_000 } },
      });
      expect([other.proposal, shown.provenance, shown.preselectedOptionId]).toStrictEqual([
        null,
        'none',
        null,
      ]);
    });

    it('stay beside a new Explain until the question is answered, and Confirm closes the rest', async () => {
      const o = await owner('ai-memory-beside');
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      await remember(o, await explainAndConfirm(o));
      const { ports } = scriptedModel(halfWithAma);
      const explained = await aiUseCases().explainQuestion(
        testSql(),
        explainCaller(webActor(o.user)),
        ports,
        {
          questionId: next.question,
          text: WORDS,
          now: minutesLater(5),
        },
      );
      const beside = await card(o, next.question);
      await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: explained.proposalId }), {
        now: minutesLater(6),
      });
      const open =
        await testSql()`select 1 from nett.ai_proposals where question_id = ${next.question} and status = 'open'`;
      expect([beside.proposal === null, open.length]).toStrictEqual([false, 0]);
    });

    it('confirm the remembered split exactly, and a retry gets the same result', async () => {
      const o = await owner('ai-memory-confirm');
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      await remember(o, await explainAndConfirm(o));
      const shown = await card(o, next.question);
      const confirmMemory = async () =>
        asUser(o.user, async (ctx) =>
          ai.confirmProposal(ctx, {
            proposalId: shown.proposal!.proposalId,
            version: shown.proposal!.version,
          }),
        );
      const first = await confirmMemory();
      await expect(confirmMemory()).resolves.toStrictEqual(first);
      const lines = await testSql()<{ account_id: string; amount: number }[]>`
        select account_id, amount_minor as amount from nett.ledger_lines
        where transaction_id = ${next.id} and account_id = any(${[o.world.ama, o.world.subscriptions]}::uuid[]) order by amount_minor, account_id`;
      expect(lines.map((l) => l.amount)).toStrictEqual([300_000, 300_000]);
    });

    it('are never shown once stale, and Confirm then says so in words for a remembered split', async () => {
      const o = await owner('ai-memory-stale');
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      await remember(o, await explainAndConfirm(o));
      const before = await card(o, next.question);
      // A person in the split archived: the subject's places moved, with no write to the payment.
      await testSql()`update nett.accounts set archived_at = now() where id = ${o.world.ama}`;
      const after = await card(o, next.question);
      const stale = async () =>
        asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: before.proposal!.proposalId }));
      expect([before.proposal === null, after.proposal]).toStrictEqual([false, null]);
      await expect(refusalOf(stale())).resolves.toStrictEqual(['conflict', 'stale']);
      await expect(messageOf(stale())).resolves.toContain('usual split');
    });

    it('are rebuilt as a new version when a write changes the payment', async () => {
      const o = await owner('ai-memory-rebuilt');
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      await remember(o, await explainAndConfirm(o));
      const before = await card(o, next.question);
      // A real write that changes the payment and leaves its question open: afterPosted rebuilds.
      await asUser(o.user, async (ctx) =>
        entries.editTransaction(ctx, { transactionId: next.id, description: 'SAMPLE HOSTING DECEMBER' }),
      );
      const after = await card(o, next.question);
      expect([after.proposal?.proposalId, after.proposal?.version]).toStrictEqual([
        before.proposal?.proposalId,
        2,
      ]);
      expect(after.proposal?.preview[0]).toMatchObject({
        kind: 'payment',
        description: 'SAMPLE HOSTING DECEMBER',
      });
    });

    it('are not shown once confirmed, and an Explain proposal (open or expired) is never shown on a card', async () => {
      const o = await owner('ai-card-hidden');
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      await remember(o, await explainAndConfirm(o));
      const memory = await card(o, next.question);
      await asUser(o.user, async (ctx) =>
        ai.confirmProposal(ctx, { proposalId: memory.proposal!.proposalId }),
      );
      const afterConfirm = await card(o, next.question);
      const third = await asUser(o.user, async (ctx) => anotherBill(ctx, { merchant: 'SAMPLE BAKERY' }), {
        now: NOW,
      });
      const { ports } = scriptedModel(halfWithAma);
      await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: third.question,
        text: WORDS,
        now: NOW,
      });
      const withExplain = await card(o, third.question);
      expect([memory.proposal === null, afterConfirm.proposal, withExplain.proposal]).toStrictEqual([
        false,
        null,
        null,
      ]);
    });

    it('show nothing when there is none, and the pre-selection as stored, paired', async () => {
      const o = await owner('ai-card-fields');
      const plain = await card(o, o.world.billQuestion);
      await testSql()`update nett.questions set provenance = 'suggested', preselected_option_id = 'a' where id = ${o.world.billQuestion}`;
      const suggested = await card(o, o.world.billQuestion);
      const unpaired =
        await testSql()`update nett.questions set provenance = 'rule', preselected_option_id = null
                                       where id = ${o.world.billQuestion}`.catch((error: unknown) =>
          codeOf(error),
        );
      expect([plain.provenance, plain.preselectedOptionId, plain.proposal]).toStrictEqual([
        'none',
        null,
        null,
      ]);
      expect([suggested.provenance, suggested.preselectedOptionId, unpaired]).toStrictEqual([
        'suggested',
        'a',
        '23514',
      ]);
    });
  });

  describe('the sweep and the database', () => {
    it('deletes expired and orphaned open proposals and clears confirmed words after 30 days, for the owner only', async () => {
      const o = await owner('ai-sweep');
      const bystander = await owner('ai-sweep-bystander');
      const kept = await explainAndConfirm(o);
      const { ports } = scriptedModel(halfWithAma);
      const open = await aiUseCases().explainQuestion(
        testSql(),
        explainCaller(webActor(bystander.user)),
        ports,
        {
          questionId: bystander.world.billQuestion,
          text: WORDS,
          now: NOW,
        },
      );
      const result = await system.sweepAiProposals(testSql(), {
        now: minutesLater(31 * 24 * 60),
        clearAfterDays: 30,
        ownerIds: [o.user.userId],
      });
      const [cleared] = await testSql()<{ turns: unknown; model_output: unknown; drafts: number }[]>`
        select turns, model_output, jsonb_array_length(drafts) as drafts from nett.ai_proposals where id = ${kept}`;
      const untouched = await testSql()`select 1 from nett.ai_proposals where id = ${open.proposalId}`;
      expect(result).toStrictEqual({ expired: 0, orphaned: 0, cleared: 1 });
      expect([cleared?.turns, cleared?.model_output, cleared?.drafts, untouched.length]).toStrictEqual([
        [],
        null,
        2,
        1,
      ]);
    });

    it('deletes an expired Explain proposal and one whose question closed', async () => {
      const o = await owner('ai-sweep-expired');
      const { ports } = scriptedModel(halfWithAma);
      await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: o.world.billQuestion,
        text: WORDS,
        now: NOW,
      });
      const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
      await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: next.question,
        text: WORDS,
        now: minutesLater(60),
      });
      await testSql()`update nett.questions set status = 'dismissed' where id = ${next.question}`;
      const result = await system.sweepAiProposals(testSql(), {
        now: minutesLater(45),
        clearAfterDays: 30,
        ownerIds: [o.user.userId],
      });
      expect(result).toStrictEqual({ expired: 1, orphaned: 1, cleared: 0 });
    });

    it('lets the owner change only a fact’s words, its split and the time', async () => {
      const o = await owner('ai-fact-columns');
      const fact = await remember(o, await explainAndConfirm(o));
      const tries = await Promise.all(
        Object.entries(FACT_COLUMN_VALUES).map(async ([column, value]) => [
          column,
          await updateAs(o, fact.id, column, value),
        ]),
      );
      expect(Object.fromEntries(tries)).toStrictEqual(
        Object.fromEntries(Object.keys(FACT_COLUMN_VALUES).map((column) => [column, expectedUpdate(column)])),
      );
    });

    it('clears every AI table with Start over', async () => {
      const o = await owner('ai-start-over');
      await remember(o, await explainAndConfirm(o));
      await everyAiTable(o);
      const before = await aiRowCounts(o.user.userId);
      await asUser(o.user, async (ctx) => workspace.resetWorkspace(ctx, { trackFrom: '2026-11-01' }), {
        now: minutesLater(10),
      });
      expect(Object.values(before).every((n) => n > 0)).toBe(true);
      await expect(aiRowCounts(o.user.userId)).resolves.toStrictEqual(zeroCounts());
    });

    it('clears every AI table with the account', async () => {
      const o = await owner('ai-delete-account');
      await remember(o, await explainAndConfirm(o));
      await everyAiTable(o);
      const before = await aiRowCounts(o.user.userId);
      await deleteTestUsers(o.user);
      expect(Object.values(before).every((n) => n > 0)).toBe(true);
      await expect(aiRowCounts(o.user.userId)).resolves.toStrictEqual(zeroCounts());
    });
  });
});
