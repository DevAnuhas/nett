/**
 * Explain, Answer, Confirm and Undo against Postgres (docs/ai.md §5, §6, §10.4; D-122), through the
 * real use-cases with a scripted model and the test seams (proposal-kit.ts): versions and expiry, a
 * new Explain replacing only the Explain proposal, `ai_calls` rows and one audit row per call, the
 * rate, Confirm's order (the stored result first), `moved_on`, `stale`, the follow-up, what Confirm
 * writes and Undo takes back, each Undo refusal, and RLS. Every test makes its own owner.
 */
import { COMBANK_SAMPLES } from '@nett/core/parsers/banks/combank/fixtures/sms.ts';
import { afterAll, describe, expect, it } from 'vitest';
import { confirmProposal } from '../../../src/ai/confirm.ts';
import { undoProposal } from '../../../src/ai/undo.ts';
import type { ExplainResult } from '../../../src/contracts-ai.ts';
import { NettError } from '../../../src/errors.ts';
import { testSql, asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import {
  acceptanceAnswer,
  agentActor,
  answerCaller,
  explainCaller,
  failingModel,
  halfWithAma,
  minutesLater,
  NOW,
  personRef,
  scriptedModel,
  seedWorld,
  aiUseCases,
  webActor,
} from './proposal-kit.ts';
import type { Script, World } from './proposal-kit.ts';

interface Owner {
  user: TestUser;
  world: World;
}

const WORDS = 'Ama and Kamal sent 1,000 each and Nimal gave me 1,000 in cash';

interface Refusal {
  code: string;
  refusal: unknown;
  retryAfter: unknown;
  message: string;
}

/** How a call was refused: its code, refusal, retry wait and message (throws if it was not). */
async function refusalOf(promise: Promise<unknown>): Promise<Refusal> {
  try {
    await promise;
  } catch (error) {
    const detail = error instanceof NettError ? (error.detail ?? {}) : {};
    return {
      code: codeOf(error),
      refusal: detail.refusal ?? null,
      retryAfter: detail.retryAfter ?? null,
      message: error instanceof Error ? error.message : '',
    };
  }
  throw new TypeError('expected a refusal');
}

/** A synthetic bank message matched to a transaction (as an SMS join would leave it). */
async function matchBankMessage(user: TestUser, transactionId: string): Promise<void> {
  const [sms] = await testSql()<{ id: string }[]>`
    insert into nett.originals (owner_id, kind, fingerprint, sender, body, received_at, via)
    values (${user.userId}, 'sms', ${crypto.randomUUID()}, 'SAMPLEBANK', 'Synthetic alert', now(), 'test')
    returning id`;
  if (sms === undefined) throw new TypeError('no original');
  await testSql()`insert into nett.evidence (owner_id, transaction_id, original_id, role)
                  values (${user.userId}, ${transactionId}, ${sms.id}, 'sms')`;
}

/** The open question about a payment. */
async function openQuestionOf(transactionId: string): Promise<string> {
  const [row] = await testSql()<{ id: string }[]>`
    select id from nett.questions where transaction_id = ${transactionId} and status = 'open'`;
  if (row === undefined) throw new TypeError('no open question');
  return row.id;
}

async function explain(o: Owner, script: Script = acceptanceAnswer, now = NOW): Promise<ExplainResult> {
  const { ports } = scriptedModel(script);
  return aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
    questionId: o.world.billQuestion,
    text: WORDS,
    now,
  });
}

async function confirm(o: Owner, proposalId: string, version?: number, now = NOW) {
  return asUser(
    o.user,
    async (ctx) => confirmProposal(ctx, { proposalId, ...(version === undefined ? {} : { version }) }),
    { now },
  );
}

/** Rows as plain objects in a plain array (postgres.js answers with its own array class). */
async function plain<T>(rows: Promise<readonly T[]>): Promise<T[]> {
  return [...(await rows)];
}

async function auditRows(o: Owner, action: string) {
  return plain(testSql()<{ outcome: string; target_id: string | null; detail: Record<string, unknown> }[]>`
    select outcome, target_id, detail from nett.audit_log where owner_id = ${o.user.userId} and action = ${action}
    order by id`);
}

async function calls(o: Owner) {
  return plain(testSql()<
    { outcome: string; error_code: string | null; input_tokens: number; cost_micro_usd: number }[]
  >`
    select outcome, error_code, input_tokens, cost_micro_usd from nett.ai_calls where owner_id = ${o.user.userId}
    order by started_at, id`);
}

async function undo(o: Owner & { proposalId: string; version: number }, version = o.version) {
  return asUser(o.user, async (ctx) => undoProposal(ctx, { proposalId: o.proposalId, version }), {
    now: minutesLater(5),
  });
}

describe('proposals', () => {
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

  async function confirmed(
    label: string,
  ): Promise<Owner & { proposalId: string; version: number; cashId: string }> {
    const o = await owner(label);
    const result = await explain(o);
    const done = await confirm(o, result.proposalId, result.version);
    const cash = done.created.find((c) => c.kind === 'cash');
    if (cash === undefined) throw new TypeError('no cash entry');
    return { ...o, proposalId: result.proposalId, version: result.version, cashId: cash.id };
  }

  describe('explain and answer', () => {
    it('makes version 1 with the exact preview, and sends refs, never ids', async () => {
      const o = await owner('ai-explain');
      const { ports, requests } = scriptedModel(acceptanceAnswer);
      const result = await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: o.world.billQuestion,
        text: WORDS,
        now: NOW,
      });
      expect([result.version, result.understood, result.followUp]).toStrictEqual([1, true, null]);
      expect(result.preview.map((d) => d.kind)).toStrictEqual([
        'payment',
        'repayment',
        'repayment',
        'cash',
        'person_balance',
        'person_balance',
        'person_balance',
      ]);
      expect(JSON.stringify(requests)).not.toContain(o.world.bill);
      expect(requests[0]?.candidates.map((c) => c.descriptor)).toContain('CEFT SAMPLE AMA');
    });

    it('logs the call, records its spend, and audits it once with counts only', async () => {
      const o = await owner('ai-explain-log');
      const uc = aiUseCases();
      const { ports } = scriptedModel(acceptanceAnswer);
      const result = await uc.explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: o.world.billQuestion,
        text: WORDS,
        now: NOW,
      });
      await expect(calls(o)).resolves.toStrictEqual([
        { outcome: 'ok', error_code: null, input_tokens: 1000, cost_micro_usd: 225 },
      ]);
      expect(uc.spend).toStrictEqual([225]);
      await expect(auditRows(o, 'web.explain_question')).resolves.toStrictEqual([
        {
          outcome: 'ok',
          target_id: result.proposalId,
          detail: { understood: true, followUp: null, drafts: 7 },
        },
      ]);
    });

    it('answers a follow-up on the same proposal, one version on', async () => {
      const o = await owner('ai-answer');
      const first = await explain(o, (request) => ({
        ...halfWithAma(request),
        shares: [{ ...halfWithAma(request).shares[0]!, person: 'Saman' }],
      }));
      const { ports, requests } = scriptedModel(halfWithAma);
      const second = await aiUseCases().answerProposal(testSql(), answerCaller(webActor(o.user)), ports, {
        proposalId: first.proposalId,
        text: 'Sorry, I meant Ama',
        now: minutesLater(1),
      });
      expect(first.followUp?.kind).toBe('new_person');
      expect([second.proposalId, second.version, second.followUp]).toStrictEqual([first.proposalId, 2, null]);
      expect(requests[0]?.followUps).toStrictEqual([
        { question: first.followUp?.question, answer: 'Sorry, I meant Ama' },
      ]);
    });

    it('scrubs a stored person label when Answer sends the preceding follow-up', async () => {
      const o = await owner('ai-answer-scrub');
      const sampleNumber = '0012–3456–7890';
      await asUser(o.user, async (ctx) => {
        await ctx.tx`insert into nett.accounts (kind, name) values ('person', ${`Sample Tester ${sampleNumber}`})`;
      });
      const first = await explain(o, (request) => {
        const ready = halfWithAma(request);
        const share = { ...ready.shares[0]!, person: personRef(request, 'Sample Tester #') };
        return { ...ready, shares: [share, share] };
      });
      expect(first.followUp?.question).toContain(sampleNumber);

      const { ports, requests } = scriptedModel(halfWithAma);
      const answer = 'Count their share once.';
      await aiUseCases().answerProposal(testSql(), answerCaller(webActor(o.user)), ports, {
        proposalId: first.proposalId,
        text: answer,
        now: minutesLater(1),
      });
      expect(requests[0]?.followUps).toStrictEqual([
        { question: "Sample Tester # appears twice. How much was Sample Tester #'s share?", answer },
      ]);
    });

    it('expires 30 minutes after its last write: Confirm and Answer then say it is gone', async () => {
      const o = await owner('ai-expiry');
      const result = await explain(o);
      const late = minutesLater(31);
      const confirmLate = await refusalOf(confirm(o, result.proposalId, undefined, late));
      const answerLate = await refusalOf(
        aiUseCases().answerProposal(
          testSql(),
          answerCaller(webActor(o.user)),
          scriptedModel(halfWithAma).ports,
          {
            proposalId: result.proposalId,
            text: 'more',
            now: late,
          },
        ),
      );
      expect([confirmLate.code, answerLate.code]).toStrictEqual(['not_found', 'not_found']);
    });

    it('replaces the question’s open Explain proposal with a new one', async () => {
      const o = await owner('ai-replace');
      const first = await explain(o);
      const second = await explain(o, acceptanceAnswer, minutesLater(2));
      const open = await testSql()<{ id: string }[]>`
        select id from nett.ai_proposals where owner_id = ${o.user.userId} and status = 'open' and source = 'explain'`;
      expect(second.proposalId).not.toBe(first.proposalId);
      expect(open.map((r) => r.id)).toStrictEqual([second.proposalId]);
    });

    it('logs a failed call and refuses with its reason; a refused answer still logs its call', async () => {
      const o = await owner('ai-failures');
      const caller = explainCaller(webActor(o.user));
      const timeout = await refusalOf(
        aiUseCases().explainQuestion(testSql(), caller, failingModel('timeout'), {
          questionId: o.world.billQuestion,
          text: WORDS,
          now: NOW,
        }),
      );
      // A minute later, so the two calls' rows sort by when they started.
      const foreign = await refusalOf(
        explain(o, (request) => ({ ...acceptanceAnswer(request), category: 'c99' }), minutesLater(1)),
      );
      expect([timeout.code, foreign.code]).toStrictEqual(['ai_unavailable', 'invalid_input']);
      const logged = await calls(o);
      const audited = await auditRows(o, 'web.explain_question');
      expect(logged.map((c) => [c.outcome, c.error_code])).toStrictEqual([
        ['timeout', 'timeout'],
        ['ok', null],
      ]);
      expect(audited.map((r) => [r.outcome, r.detail])).toStrictEqual([
        ['error', { error: 'ai_unavailable', reason: 'timeout' }],
        ['error', { error: 'invalid_input' }],
      ]);
    });

    it('refuses empty or long words, other questions and money in, without calling the model', async () => {
      const o = await owner('ai-refuse');
      const { ports, requests } = scriptedModel(acceptanceAnswer);
      const caller = explainCaller(webActor(o.user));
      const run = async (questionId: string, text: string) =>
        refusalOf(aiUseCases().explainQuestion(testSql(), caller, ports, { questionId, text, now: NOW }));
      const moneyInQuestion = await openQuestionOf(o.world.amaIn);
      const results = await Promise.all([
        run(o.world.billQuestion, '   '),
        run(o.world.billQuestion, 'x'.repeat(1001)),
        run(moneyInQuestion, WORDS),
        run(crypto.randomUUID(), WORDS),
      ]);
      expect(results.map((r) => r.code)).toStrictEqual([
        'invalid_input',
        'invalid_input',
        'invalid_input',
        'not_found',
      ]);
      expect(requests).toHaveLength(0);
    });

    it('uses generic descriptions for bank transfers in the subject and candidate window', async () => {
      const o = await owner('ai-bank-reference');
      await asUser(o.user, async (ctx) => {
        await ctx.tx`
          update nett.transactions set kind = 'transfer', source = 'sms', merchant = null, description = 'A9C7D2'
          where id = ${o.world.bill}`;
        await ctx.tx`
          update nett.transactions set kind = 'transfer', source = 'statement', merchant = null, description = 'B2R5S8'
          where id = ${o.world.amaIn}`;
      });
      const { ports, requests } = scriptedModel(halfWithAma);
      await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
        questionId: o.world.billQuestion,
        text: 'I split this payment with Ama.',
        now: NOW,
      });
      expect(requests[0]?.payment).toMatchObject({ descriptor: 'Bank transfer', amount: '-4000.00' });
      expect(requests[0]?.candidates).toContainEqual(
        expect.objectContaining({
          descriptor: 'Bank transfer',
          amount: '1000.00',
          date: '2026-11-27',
        }),
      );
      expect(JSON.stringify(requests)).not.toMatch(/A9C7D2|B2R5S8/u);
    });

    it('rejects pasted bank alerts, codes and labeled account fields in Explain and Answer before inference', async () => {
      const o = await owner('ai-bank-paste');
      const first = await explain(o, (request) => ({
        ...halfWithAma(request),
        follow_up_question: 'What happened next?',
      }));
      const { ports, requests } = scriptedModel(halfWithAma);
      const actor = webActor(o.user);
      const bankInputs = [
        'LKR 1,500.00 debited from AC **0001 for Funds Transfer CEFT TO *567 05/11/2026 09:00:12',
        '000000 is your OTP for this sample payment',
        'Use A/C*567 for that sample payment',
        'Available balance: LKR 1200.00',
        'Available balance: Rs. 1,200.00',
        'I paid for lunch. Balance: Rs. 1,200.00',
        'Card: 5678',
        COMBANK_SAMPLES.declined.replace('amount was', 'amount\nwas'),
        `Ama paid me back. ${COMBANK_SAMPLES.credit}`,
        `Here is a test payment. ${COMBANK_SAMPLES.declined}`,
      ];
      for (const text of bankInputs) {
        // oxlint-disable-next-line no-await-in-loop -- every input is checked against both entry points
        const rejected = await Promise.all([
          refusalOf(
            aiUseCases().explainQuestion(testSql(), explainCaller(actor), ports, {
              questionId: o.world.billQuestion,
              text,
              now: minutesLater(1),
            }),
          ),
          refusalOf(
            aiUseCases().answerProposal(testSql(), answerCaller(actor), ports, {
              proposalId: first.proposalId,
              text,
              now: minutesLater(1),
            }),
          ),
        ]);
        expect(rejected.map((item) => item.code)).toStrictEqual(['invalid_input', 'invalid_input']);
      }
      expect(requests).toHaveLength(0);
      await expect(calls(o)).resolves.toHaveLength(1);
      const answer = 'Use 1500 as my share and split the rest with Ama.';
      await aiUseCases().answerProposal(testSql(), answerCaller(actor), ports, {
        proposalId: first.proposalId,
        text: answer,
        now: minutesLater(2),
      });
      expect(requests[0]?.followUps[0]?.answer).toBe(answer);
      await aiUseCases().explainQuestion(testSql(), explainCaller(actor), ports, {
        questionId: o.world.billQuestion,
        text: answer,
        now: minutesLater(3),
      });
      expect(requests[1]?.explanation).toBe(answer);
    });

    it.each([
      [`Earlier words. ${COMBANK_SAMPLES.credit}`, 'Sample note'],
      ['Original sample words', 'Card: 5678'],
      ['Original sample words', 'Available balance: Rs. 1,200.00'],
    ])('rechecks all saved turns before Answer reserves a call', async (firstText, answerText) => {
      const o = await owner('ai-saved-bank-field');
      const first = await explain(o, halfWithAma);
      await asUser(o.user, async (ctx) => {
        await ctx.tx`update nett.ai_proposals
          set turns = ${ctx.tx.json([
            { text: firstText, answering: null },
            { text: answerText, answering: null },
          ])}
          where id = ${first.proposalId}`;
      });
      const { ports, requests } = scriptedModel(halfWithAma);
      const failure = await refusalOf(
        aiUseCases().answerProposal(testSql(), answerCaller(webActor(o.user)), ports, {
          proposalId: first.proposalId,
          text: 'Ama paid 1500',
          now: minutesLater(1),
        }),
      );
      expect(failure.code).toBe('invalid_input');
      expect(requests).toHaveLength(0);
      await expect(calls(o)).resolves.toHaveLength(1);
    });

    it('answers off when the runtime has no model', async () => {
      const o = await owner('ai-no-model');
      const off = await refusalOf(
        aiUseCases().explainQuestion(testSql(), explainCaller(webActor(o.user)), null, {
          questionId: o.world.billQuestion,
          text: WORDS,
          now: NOW,
        }),
      );
      expect([off.code, await calls(o)]).toStrictEqual(['ai_unavailable', []]);
    });

    it('limits Explain and Answer to 30 calls an hour, saying when to try again', async () => {
      const o = await owner('ai-rate');
      await asUser(o.user, async (ctx) => {
        for (let i = 0; i < 30; i += 1) {
          // oxlint-disable-next-line no-await-in-loop -- thirty rows, one by one
          await ctx.tx`
            insert into nett.ai_calls (kind, model, prompt_version, price_version, started_at, latency_ms, outcome)
            values ('explanation', 'gpt-6-luna', 'explain-1', 'draft-2026-12', ${minutesLater(-50 + i)}, 1, 'ok')`;
        }
      });
      const limited = await refusalOf(explain(o));
      expect([limited.code, limited.retryAfter]).toStrictEqual(['rate_limited', 600]);
      await expect(calls(o)).resolves.toHaveLength(30);
    });
  });

  describe('confirm', () => {
    it('writes exactly the drafts: the bill split, two repayments linked, one cash entry', async () => {
      const o = await owner('ai-confirm');
      const result = await explain(o);
      const done = await confirm(o, result.proposalId, result.version);
      const lines = await plain(testSql()<{ name: string; amount: number }[]>`
        select a.name, l.amount_minor as amount from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
        where l.transaction_id = ${o.world.bill} and a.kind in ('expense', 'person') order by a.name`);
      const links = await testSql()<{ from_id: string }[]>`
        select from_transaction_id as from_id from nett.transaction_links where to_transaction_id = ${o.world.bill} and kind = 'settles'
        order by from_transaction_id`;
      expect(lines).toStrictEqual([
        { name: 'Sample Ama', amount: 100_000 },
        { name: 'Sample Kamal', amount: 100_000 },
        { name: 'Sample Nimal', amount: 100_000 },
        { name: 'Subscriptions', amount: 100_000 },
      ]);
      expect(links.map((l) => l.from_id)).toStrictEqual([o.world.amaIn, o.world.kamalIn].toSorted());
      expect(done.changed.map((c) => c.kind)).toStrictEqual(['payment', 'repayment', 'repayment']);
    });

    it('answers the question by the actor, stamps how it was classified, and settles everyone', async () => {
      const o = await owner('ai-confirm-state');
      const result = await explain(o);
      await asUser(o.user, async (ctx) => confirmProposal(ctx, { proposalId: result.proposalId }), {
        now: NOW,
        actor: agentActor(o.user),
      });
      const question = await plain(testSql()<{ status: string; answered_via: string }[]>`
        select status::text, answered_via::text from nett.questions where id = ${o.world.billQuestion}`);
      const via = await testSql()<{ classified_via: string }[]>`
        select classified_via::text from nett.transactions where id = any(${[o.world.bill, o.world.amaIn]}::uuid[])`;
      const balances = await testSql()<{ balance: number }[]>`
        select coalesce(sum(balance_minor), 0)::bigint as balance from nett.account_balances
        where account_id = any(${[o.world.ama, o.world.kamal, o.world.nimal]}::uuid[]) group by account_id`;
      expect(question).toStrictEqual([{ status: 'answered', answered_via: 'agent_token' }]);
      expect(via.map((v) => v.classified_via)).toStrictEqual(['agent', 'agent']);
      expect(balances.map((b) => b.balance)).toStrictEqual([0, 0, 0]);
    });

    it('returns the stored result again before any other check, whatever happened since', async () => {
      const o = await owner('ai-confirm-again');
      const result = await explain(o);
      const first = await confirm(o, result.proposalId, result.version);
      // Since: the bill is linked elsewhere (its fingerprint moved) and its question is closed, and
      // the retry sends a version that is not the proposal's and comes long after its expiry.
      await testSql()`insert into nett.transaction_links (owner_id, from_transaction_id, to_transaction_id, kind)
                      values (${o.user.userId}, ${o.world.oldAmaIn}, ${o.world.bill}, 'refund_of')`;
      const again = await confirm(o, result.proposalId, result.version + 5, minutesLater(90));
      expect(again).toStrictEqual(first);
    });

    it('refuses moved_on for an older version, and a pending follow-up', async () => {
      const o = await owner('ai-moved-on');
      const result = await explain(o);
      const movedOn = await refusalOf(confirm(o, result.proposalId, result.version + 1));
      const o2 = await owner('ai-follow-up');
      const pending = await explain(o2, (request) => ({
        ...halfWithAma(request),
        follow_up_question: 'Was it for work?',
      }));
      const blocked = await refusalOf(confirm(o2, pending.proposalId));
      expect([movedOn.refusal, blocked.refusal]).toStrictEqual(['moved_on', 'follow_up_pending']);
    });

    it('refuses stale when the payment changed or its question closed since the preview', async () => {
      const o = await owner('ai-stale');
      const result = await explain(o);
      await testSql()`insert into nett.transaction_links (owner_id, from_transaction_id, to_transaction_id, kind)
                      values (${o.user.userId}, ${o.world.oldAmaIn}, ${o.world.bill}, 'refund_of')`;
      const changed = await refusalOf(confirm(o, result.proposalId));
      const o2 = await owner('ai-stale-question');
      const result2 = await explain(o2);
      await testSql()`update nett.questions set status = 'dismissed' where id = ${o2.world.billQuestion}`;
      const closed = await refusalOf(confirm(o2, result2.proposalId));
      expect([changed.refusal, closed.refusal]).toStrictEqual(['stale', 'stale']);
      expect(changed.message).toContain('Explain it again');
    });

    it('is not the person’s for another owner: not found, and nothing changes', async () => {
      const o = await owner('ai-rls-owner');
      const stranger = await owner('ai-rls-stranger');
      const result = await explain(o);
      const foreign = await refusalOf(
        asUser(stranger.user, async (ctx) => confirmProposal(ctx, { proposalId: result.proposalId })),
      );
      const seen = await asUser(
        stranger.user,
        async (ctx) => ctx.tx`select id from nett.ai_proposals where id = ${result.proposalId}`,
      );
      expect([foreign.code, seen.length]).toStrictEqual(['not_found', 0]);
    });
  });

  describe('undo', () => {
    it('takes everything back, asks the question again, and does nothing the second time', async () => {
      const o = await confirmed('ai-undo');
      const first = await undo(o);
      const second = await undo(o);
      const billLines = await plain(testSql()<{ role: string | null }[]>`
        select a.system_role as role from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
        where l.transaction_id = ${o.world.bill} and a.kind = 'expense'`);
      const questions = await testSql()<{ kind: string }[]>`
        select kind from nett.questions where transaction_id = any(${[o.world.bill, o.world.amaIn]}::uuid[]) and status = 'open'
        order by kind`;
      expect([first.undone, first.voided, first.restored.length]).toStrictEqual([true, [o.cashId], 3]);
      expect(second).toStrictEqual({
        proposalId: o.proposalId,
        undone: false,
        voided: [],
        restored: [],
        archivedPeople: [],
      });
      expect([billLines, questions.map((q) => q.kind)]).toStrictEqual([
        [{ role: 'uncategorised' }],
        ['categorize', 'transfer_or_spend'],
      ]);
    });

    it('voids the cash entry and removes the links, leaving no balance behind', async () => {
      const o = await confirmed('ai-undo-ledger');
      await undo(o);
      const cash = await plain(testSql()<{ state: string }[]>`
        select state::text from nett.transactions where id = ${o.cashId}`);
      const links =
        await testSql()`select 1 from nett.transaction_links where to_transaction_id = ${o.world.bill}`;
      const balance = await testSql()<{ balance: number }[]>`
        select coalesce(sum(balance_minor), 0)::bigint as balance from nett.account_balances
        where account_id = any(${[o.world.ama, o.world.kamal, o.world.nimal]}::uuid[])`;
      expect([cash, links.length, balance[0]?.balance]).toStrictEqual([[{ state: 'void' }], 0, 0]);
    });

    it('refuses moved_on for another version, and not_confirmed before Confirm', async () => {
      const o = await confirmed('ai-undo-version');
      const wrong = await refusalOf(undo(o, o.version + 1));
      const o2 = await owner('ai-undo-open');
      const open = await explain(o2);
      const early = await refusalOf(
        asUser(o2.user, async (ctx) => undoProposal(ctx, { proposalId: open.proposalId, version: 1 }), {
          now: minutesLater(5),
        }),
      );
      expect([wrong.refusal, early.refusal]).toStrictEqual(['moved_on', 'not_confirmed']);
    });

    it('refuses changed once the payment was filed differently', async () => {
      const o = await confirmed('ai-undo-changed');
      await testSql()`update nett.ledger_lines set account_id = ${o.world.subscriptions}
                      where transaction_id = ${o.world.bill} and account_id = ${o.world.ama}`;
      await expect(refusalOf(undo(o))).resolves.toMatchObject({ code: 'conflict', refusal: 'changed' });
    });

    it('refuses linked once another payment is linked to the bill', async () => {
      const o = await confirmed('ai-undo-linked');
      await testSql()`insert into nett.transaction_links (owner_id, from_transaction_id, to_transaction_id, kind)
                      values (${o.user.userId}, ${o.world.oldAmaIn}, ${o.world.bill}, 'refund_of')`;
      await expect(refusalOf(undo(o))).resolves.toMatchObject({ code: 'conflict', refusal: 'linked' });
    });

    it('refuses already_void once the bill was voided', async () => {
      const o = await confirmed('ai-undo-void');
      await testSql()`update nett.transactions set state = 'void', void_reason = 'gone' where id = ${o.world.bill}`;
      await expect(refusalOf(undo(o))).resolves.toMatchObject({ code: 'conflict', refusal: 'already_void' });
    });

    it('refuses counted_since once the cash was counted after Confirm', async () => {
      const o = await confirmed('ai-undo-counted');
      await testSql()`insert into nett.cash_counts (owner_id, account_id, counted_minor, expected_minor, gap_minor, counted_at)
                      values (${o.user.userId}, ${o.world.cash}, 0, 0, 0, now())`;
      await expect(refusalOf(undo(o))).resolves.toMatchObject({ code: 'conflict', refusal: 'counted_since' });
    });

    it('refuses bank_message once a bank message was matched to the cash entry', async () => {
      const o = await confirmed('ai-undo-sms');
      await matchBankMessage(o.user, o.cashId);
      await expect(refusalOf(undo(o))).resolves.toMatchObject({ code: 'conflict', refusal: 'bank_message' });
    });

    it('refuses already_void when the cash entry was voided by something else', async () => {
      const o = await confirmed('ai-undo-cash-void');
      await testSql()`update nett.transactions set state = 'void', void_reason = 'added by mistake' where id = ${o.cashId}`;
      await expect(refusalOf(undo(o))).resolves.toMatchObject({ code: 'conflict', refusal: 'already_void' });
    });
  });
});
