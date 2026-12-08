/**
 * The edges of proposals (docs/ai.md §5, §6, §10.4; D-122): a payment filed in part, no connection
 * held across the model call, Confirm and Undo at once, other owners' proposals, the estimated cost
 * of a call that was sent but never answered, and a call's row settled once. Every test makes its
 * own owner; nothing here touches Nett's global AI state (the gate and the spend are seams).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { EXPLAIN_SETTINGS } from '../../../src/ai/config.ts';
import { openAiModel } from '../../../src/ai/openai.ts';
import { reserveCall } from '../../../src/ai/rate.ts';
import { createDb, one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { accounts, ai, review } from '../../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, TEST_DATABASE_URL, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import {
  aiUseCases,
  anotherBill,
  answerCaller,
  explainCaller,
  halfWithAma,
  minutesLater,
  NOW,
  scriptedModel,
  seedWorld,
  webActor,
} from './proposal-kit.ts';
import type { World } from './proposal-kit.ts';

interface Owner {
  user: TestUser;
  world: World;
}

const WORDS = 'Ama owes me half of the hosting bill';

/** How a call ended: 'ok', a NettError code with its refusal, or a Postgres error code. */
async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    const detail: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'detail') : null;
    const refusal: unknown =
      typeof detail === 'object' && detail !== null ? Reflect.get(detail, 'refusal') : null;
    return typeof refusal === 'string' ? `${codeOf(error)}:${refusal}` : codeOf(error);
  }
}

/** A SAMPLE HOSTING bill filed in part: Rs 1,000 to Subscriptions, Rs 3,000 still open, with its question. */
async function partFiledBill(ctx: Ctx, world: World): Promise<{ id: string; question: string }> {
  const [txn] = await ctx.tx<{ id: string }[]>`
    insert into nett.transactions (kind, state, source, purchase_date, description, merchant)
    values ('purchase', 'confirmed', 'manual', '2026-11-28', 'SAMPLE HOSTING', 'SAMPLE HOSTING') returning id`;
  if (txn === undefined) throw new TypeError('no transaction');
  await ctx.tx`
    insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
    select ${txn.id}::uuid, ${world.cash}::uuid, -400000, 'LKR'
    union all select ${txn.id}::uuid, ${world.subscriptions}::uuid, 100000, 'LKR'
    union all select ${txn.id}::uuid, id, 300000, 'LKR' from nett.accounts where system_role = 'uncategorised'`;
  const [question] = await ctx.tx<{ id: string }[]>`
    insert into nett.questions (kind, prompt, options, transaction_id, dedupe_key)
    values ('categorize', 'Rs 4,000.00 at SAMPLE HOSTING on 28 Nov. What was it?', '[]', ${txn.id}, ${`txn:${txn.id}:categorize`})
    returning id`;
  if (question === undefined) throw new TypeError('no question');
  return { id: txn.id, question: question.id };
}

/** The status of a proposal, as stored. */
async function statusOf(proposalId: string): Promise<string | null> {
  const [row] = await testSql()<
    { status: string }[]
  >`select status from nett.ai_proposals where id = ${proposalId}`;
  return row?.status ?? null;
}

/** What a proposal's status must be after a Confirm and an Undo raced: undone only if Undo won through. */
function statusAfterRace(undo: string): string {
  return undo === 'ok' ? 'undone' : 'confirmed';
}

async function explain(o: Owner, questionId = o.world.billQuestion) {
  const { ports } = scriptedModel(halfWithAma);
  return aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
    questionId,
    text: WORDS,
    now: NOW,
  });
}

describe('proposal edges', () => {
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

  it('never supplies a starting balance or a statement opening balance as a linking candidate', async () => {
    const o = await owner('ai-balance-candidate');
    await asUser(
      o.user,
      async (ctx) => {
        const bank = await accounts.createAccount(ctx, {
          kind: 'bank',
          name: 'Sample bank',
          currency: 'LKR',
          startingBalanceMinor: 987_654,
        });
        const anchor = one(
          await ctx.tx<{ id: string }[]>`
        insert into nett.transactions (kind, state, source, purchase_date, description)
        values ('opening_balance', 'confirmed', 'statement', '2026-11-29', 'Statement opening balance') returning id`,
        );
        await ctx.tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
        select ${anchor.id}::uuid, ${bank.id}::uuid, 765432, 'LKR'
        union all select ${anchor.id}::uuid, id, -765432, 'LKR' from nett.accounts where system_role = 'opening_balances'`;
      },
      { now: NOW },
    );
    const { ports, requests } = scriptedModel(halfWithAma);
    await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
      questionId: o.world.billQuestion,
      text: WORDS,
      now: NOW,
    });
    expect(
      requests.flatMap((request) => request.candidates.map((candidate) => candidate.amount)),
    ).toStrictEqual(['1000.00', '1000.00', '1000.00']);
  });

  it('refuses an answer to a previous proposal version before calling the model again', async () => {
    const o = await owner('ai-old-follow-up');
    const { ports, requests } = scriptedModel(halfWithAma);
    const use = aiUseCases();
    const actor = webActor(o.user);
    const first = await use.explainQuestion(testSql(), explainCaller(actor), ports, {
      questionId: o.world.billQuestion,
      text: WORDS,
      now: NOW,
    });
    const response = {
      proposalId: first.proposalId,
      version: first.version,
      text: 'This is a shared payment',
      now: NOW,
    };
    const second = await use.answerProposal(testSql(), answerCaller(actor), ports, response);
    expect(second.version).toBe(first.version + 1);
    await expect(use.answerProposal(testSql(), answerCaller(actor), ports, response)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'moved_on' },
    });
    expect(requests).toHaveLength(2);
  });

  it('refuses a payment filed in part, for Explain and for a remembered split', async () => {
    const o = await owner('ai-part-filed');
    const part = await asUser(o.user, async (ctx) => partFiledBill(ctx, o.world), { now: NOW });
    await expect(explain(o, part.question)).rejects.toMatchObject({
      code: 'invalid_input',
      message:
        'Part of this payment is already filed, so Nett can’t work out the rest from your words. Choose an answer instead.',
    });
    const done = await explain(o);
    await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: done.proposalId }), {
      now: NOW,
    });
    await asUser(o.user, async (ctx) => ai.rememberProposal(ctx, { proposalId: done.proposalId }), {
      now: NOW,
    });
    const card = await asUser(o.user, async (ctx) => review.getQuestion(ctx, part.question), {
      readOnly: true,
    });
    expect(card.proposal).toBeNull();
  });

  it('holds no connection while the model is called', async () => {
    const o = await owner('ai-one-connection');
    // One connection only: a query from inside the model call would wait forever if Explain held it.
    const single = createDb(TEST_DATABASE_URL, { max: 1 });
    try {
      const probes: string[] = [];
      const { ports } = scriptedModel(async (request) => {
        const probe = single`select 1 as one`;
        const late = AbortSignal.timeout(5000);
        probes.push(
          await Promise.race([
            probe.then(() => 'ok'),
            // oxlint-disable-next-line promise/avoid-new -- a deadline for the probe
            new Promise<string>((resolve) => {
              late.addEventListener('abort', () => {
                resolve('blocked');
              });
            }),
          ]),
        );
        return halfWithAma(request);
      });
      const result = await aiUseCases().explainQuestion(single, explainCaller(webActor(o.user)), ports, {
        questionId: o.world.billQuestion,
        text: WORDS,
        now: NOW,
      });
      expect([result.understood, probes]).toStrictEqual([true, ['ok']]);
    } finally {
      await single.end({ timeout: 5 });
    }
  });

  it('settles Confirm and Undo at once to one outcome, never a deadlock', async () => {
    const o = await owner('ai-confirm-undo');
    const result = await explain(o);
    const [confirmed, undone] = await Promise.all([
      outcome(
        asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: result.proposalId }), {
          now: NOW,
        }),
      ),
      outcome(
        asUser(o.user, async (ctx) => ai.undoProposal(ctx, { proposalId: result.proposalId, version: 1 }), {
          now: minutesLater(1),
        }),
      ),
    ]);
    expect(confirmed).toBe('ok');
    expect(['ok', 'conflict:not_confirmed']).toContain(undone);
    await expect(statusOf(result.proposalId)).resolves.toBe(statusAfterRace(undone));
  });

  it('is not another owner’s to undo, remember or answer, and nothing is written', async () => {
    const o = await owner('ai-owner-only');
    const stranger = await owner('ai-owner-stranger');
    const result = await explain(o);
    await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: result.proposalId }), {
      now: NOW,
    });
    const tries = await Promise.all([
      outcome(
        asUser(stranger.user, async (ctx) =>
          ai.undoProposal(ctx, { proposalId: result.proposalId, version: 1 }),
        ),
      ),
      outcome(
        asUser(stranger.user, async (ctx) => ai.rememberProposal(ctx, { proposalId: result.proposalId })),
      ),
      outcome(
        aiUseCases().answerProposal(
          testSql(),
          answerCaller(webActor(stranger.user)),
          scriptedModel(halfWithAma).ports,
          {
            proposalId: result.proposalId,
            text: 'more',
            now: NOW,
          },
        ),
      ),
    ]);
    const [written] = await testSql()<{ calls: number; facts: number }[]>`
      select (select count(*) from nett.ai_calls where owner_id = ${stranger.user.userId})::int as calls,
             (select count(*) from nett.memory_facts where owner_id = any(${[o.user.userId, stranger.user.userId]}::uuid[]))::int as facts`;
    expect(tries).toStrictEqual(['not_found', 'not_found', 'not_found']);
    expect([written, await statusOf(result.proposalId)]).toStrictEqual([{ calls: 0, facts: 0 }, 'confirmed']);
  });

  it('records an estimated cost for a call sent but never answered, and nothing for an HTTP error', async () => {
    const o = await owner('ai-estimated');
    const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
    const uc = aiUseCases();
    const lost = openAiModel({
      apiKey: 'test-placeholder-key',
      fetch: async () => {
        throw new DOMException('the answer never came', 'TimeoutError');
      },
    });
    const refused = openAiModel({
      apiKey: 'test-placeholder-key',
      fetch: async () => Response.json({ error: { message: 'busy' } }, { status: 503 }),
    });
    const reasons = await Promise.all([
      outcome(
        uc.explainQuestion(
          testSql(),
          explainCaller(webActor(o.user)),
          { model: lost },
          { questionId: o.world.billQuestion, text: WORDS, now: NOW },
        ),
      ),
      outcome(
        uc.explainQuestion(
          testSql(),
          explainCaller(webActor(o.user)),
          { model: refused },
          { questionId: next.question, text: WORDS, now: minutesLater(1) },
        ),
      ),
    ]);
    const calls = await testSql()<{ outcome: string; error_code: string; cost: number }[]>`
      select outcome, error_code, cost_micro_usd as cost from nett.ai_calls where owner_id = ${o.user.userId}
      order by started_at`;
    expect(reasons).toStrictEqual(['ai_unavailable', 'ai_unavailable']);
    expect(calls.map((c) => [c.outcome, c.error_code, c.cost > 0])).toStrictEqual([
      ['timeout', 'timeout_estimated_cost', true],
      ['outage', 'http_503_estimated_cost', true],
    ]);
    expect(uc.spend.toSorted((a, b) => b - a)[0]).toBe(calls[0]?.cost);
  });

  it('books a billed response once after Start over removes the owner’s call row', async () => {
    const o = await owner('ai-erased-in-flight');
    const { ports } = scriptedModel(halfWithAma);
    const uc = aiUseCases();
    const removed = await outcome(
      uc.explainQuestion(
        testSql(),
        explainCaller(webActor(o.user)),
        {
          model: {
            ...ports.model,
            async readExplanation(request, signal) {
              const answer = await ports.model.readExplanation(request, signal);
              // Only this synthetic owner’s call is removed, as Start over would remove it.
              await testSql()`delete from nett.ai_calls where owner_id = ${o.user.userId}`;
              return answer;
            },
          },
        },
        { questionId: o.world.billQuestion, text: WORDS, now: NOW },
      ),
    );
    expect(removed).not.toBe('ok');
    expect(uc.spend).toStrictEqual([225]);
  });

  it('settles a call’s row once, and only the owner’s', async () => {
    const o = await owner('ai-settle-once');
    const stranger = await owner('ai-settle-stranger');
    const call = await asUser(o.user, async (ctx) => reserveCall(ctx, EXPLAIN_SETTINGS), { now: NOW });
    const settle = async (user: TestUser, errorCode: string | null = null) =>
      asUser(user, async (ctx) => {
        const [row] = await ctx.tx<{ settled: boolean }[]>`
          select nett.ai_settle_call(${call}, 'ok', 1, 0, 0, 0, ${errorCode}, null) as settled`;
        return row?.settled;
      });
    await expect(settle(stranger.user)).resolves.toBe(false);
    const reserved = one(
      await testSql()<{ outcome: string; error_code: string }[]>`
        select outcome, error_code from nett.ai_calls where id = ${call} and owner_id = ${o.user.userId}`,
      'call',
    );
    expect(reserved).toStrictEqual({ outcome: 'outage', error_code: 'in_flight' });
    await expect(settle(o.user, 'in_flight')).rejects.toMatchObject({ code: '22023' });
    await expect(settle(o.user)).resolves.toBe(true);
    await expect(settle(o.user)).resolves.toBe(false);
  });
});
