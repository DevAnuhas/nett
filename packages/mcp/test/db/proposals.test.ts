/**
 * The five proposal tools (docs/ai.md §10.5, ARCHITECTURE.md §9): explain_question and
 * answer_proposal run outside `audited` (the use-case audits itself under mcp.<tool>, with the
 * function's model ports), errors carry the AI reason or the refusal, and confirm_proposal,
 * undo_proposal and remember_proposal run as the agent with counts in their audit rows. The real
 * confirm, undo and remember run on a proposal made through the server's test seams (no model).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { aiUnavailable, NettError } from '@nett/server';
import type { AiPorts } from '@nett/server';
import { AgentPrincipal, callTool } from '../../src/call.ts';
import type { ToolResult } from '../../src/call.ts';
import type { UseCases } from '../../src/tools.ts';
import { defaultUseCases } from '../../src/tools.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  aiUseCases,
  explainCaller,
  halfWithAma,
  NOW,
  scriptedModel,
  seedWorld,
  webActor,
} from '../../../server/test/db/ai/proposal-kit.ts';
import { fakeUseCases, IDS, SAMPLE_EXPLAIN } from './fakes.ts';

function agent(user: TestUser): AgentPrincipal {
  return new AgentPrincipal(
    { type: 'agent_token', userId: user.userId, id: crypto.randomUUID(), label: 'Sample agent' },
    'read_write',
  );
}

function textOf(result: ToolResult): string {
  return result.content.map((c) => c.text).join('');
}

async function auditOf(user: TestUser, actorId: string) {
  const rows = await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
    select action, outcome, detail from nett.audit_log where owner_id = ${user.userId} and actor_id = ${actorId} order by id`;
  // A plain array (postgres.js answers with its own array class).
  return [...rows];
}

const PORTS: AiPorts = scriptedModel(halfWithAma).ports;

describe('the proposal tools', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('mcp-proposals');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await deleteTestUsers(user);
  });

  it('runs explain_question outside audited, with the caller’s action and the function’s model', async () => {
    const principal = agent(user);
    const explainQuestion = vi.fn<UseCases['ai']['explainQuestion']>(async () => SAMPLE_EXPLAIN);
    const at = new Date('2026-12-01T10:00:00Z');
    const result = await callTool(
      { sql: testSql(), useCases: fakeUseCases({ ai: { explainQuestion } }), aiPorts: PORTS, now: () => at },
      principal,
      'explain_question',
      { questionId: IDS.question, text: '  Lunch with a friend  ' },
    );
    expect(result.structuredContent).toMatchObject({ proposalId: IDS.rule, version: 1, understood: true });
    expect(explainQuestion).toHaveBeenCalledWith(
      testSql(),
      { actor: principal.actor, audit: { action: 'mcp.explain_question' } },
      PORTS,
      { questionId: IDS.question, text: 'Lunch with a friend', now: at },
    );
    // The use-case writes the call's one audit row; callTool writes none for it.
    await expect(auditOf(user, principal.actor.id!)).resolves.toStrictEqual([]);
  });

  it('passes no model when the function has no key, and answer_proposal its own action', async () => {
    const principal = agent(user);
    const answerProposal = vi.fn<UseCases['ai']['answerProposal']>(async () => ({
      ...SAMPLE_EXPLAIN,
      version: 2,
    }));
    await callTool(
      { sql: testSql(), useCases: fakeUseCases({ ai: { answerProposal } }) },
      principal,
      'answer_proposal',
      {
        proposalId: IDS.rule,
        text: 'She owes half',
        version: 1,
      },
    );
    expect(answerProposal.mock.calls[0]?.[1]).toStrictEqual({
      actor: principal.actor,
      audit: { action: 'mcp.answer_proposal' },
    });
    expect(answerProposal.mock.calls[0]?.[2]).toBeNull();
  });

  it('says why the AI could not answer, by its reason', async () => {
    const explainQuestion = vi.fn<UseCases['ai']['explainQuestion']>(async () => {
      throw aiUnavailable('cap');
    });
    const result = await callTool(
      { sql: testSql(), useCases: fakeUseCases({ ai: { explainQuestion } }) },
      agent(user),
      'explain_question',
      {
        questionId: IDS.question,
        text: 'Lunch',
      },
    );
    expect([result.isError, textOf(result).startsWith('Error (ai_unavailable: cap):')]).toStrictEqual([
      true,
      true,
    ]);
    expect(result.structuredContent).toMatchObject({ error: { code: 'ai_unavailable', reason: 'cap' } });
  });

  it('says which refusal a proposal call met, and audits it as an error', async () => {
    const principal = agent(user);
    const confirmProposal = vi.fn<UseCases['ai']['confirmProposal']>(async () => {
      throw new NettError('conflict', 'The payment changed since this was worked out. Explain it again.', {
        refusal: 'stale',
      });
    });
    const result = await callTool(
      { sql: testSql(), useCases: fakeUseCases({ ai: { confirmProposal } }) },
      principal,
      'confirm_proposal',
      {
        proposalId: IDS.rule,
        version: 1,
      },
    );
    expect(textOf(result)).toContain('Error (conflict: stale):');
    expect(result.structuredContent).toMatchObject({ error: { code: 'conflict', refusal: 'stale' } });
    await expect(auditOf(user, principal.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.confirm_proposal', outcome: 'error', detail: { error: 'conflict' } },
    ]);
  });

  it('refuses words that are empty or too long before anything runs, and audits it', async () => {
    const principal = agent(user);
    const explainQuestion = vi.fn<UseCases['ai']['explainQuestion']>(async () => SAMPLE_EXPLAIN);
    const useCases = fakeUseCases({ ai: { explainQuestion } });
    const results = await Promise.all(
      ['   ', 'x'.repeat(1001)].map(async (text) =>
        callTool({ sql: testSql(), useCases }, principal, 'explain_question', {
          questionId: IDS.question,
          text,
        }),
      ),
    );
    expect(results.map((r) => textOf(r).startsWith('Error (invalid_input)'))).toStrictEqual([true, true]);
    expect(explainQuestion).not.toHaveBeenCalled();
    await expect(auditOf(user, principal.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.explain_question', outcome: 'error' },
      { action: 'mcp.explain_question', outcome: 'error' },
    ]);
  });
});

describe('confirm, undo and remember through MCP, for real', () => {
  let user: TestUser;
  let proposalId: string;
  let bill: string;

  beforeAll(async () => {
    user = await createTestUser('mcp-proposals-real');
    const world = await asUser(user, async (ctx) => seedWorld(ctx), { now: NOW });
    ({ bill } = world);
    const explained = await aiUseCases().explainQuestion(testSql(), explainCaller(webActor(user)), PORTS, {
      questionId: world.billQuestion,
      text: 'Ama owes me half',
      now: NOW,
    });
    ({ proposalId } = explained);
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('confirms as the agent, stamps agent, then remembers and undoes, each audited with counts', async () => {
    const principal = agent(user);
    // The proposal was made at NOW: the calls run on that clock, before it expires.
    const deps = { sql: testSql(), useCases: defaultUseCases, now: () => NOW };
    const confirmed = await callTool(deps, principal, 'confirm_proposal', { proposalId, version: 1 });
    const remembered = await callTool(deps, principal, 'remember_proposal', { proposalId });
    const undone = await callTool(deps, principal, 'undo_proposal', { proposalId, version: 1 });
    const [via] = await testSql()<
      { classified_via: string }[]
    >`select classified_via::text from nett.transactions where id = ${bill}`;
    expect([confirmed.isError, remembered.isError, undone.structuredContent?.undone]).toStrictEqual([
      undefined,
      undefined,
      true,
    ]);
    expect([remembered.structuredContent?.replaced, via?.classified_via]).toStrictEqual([null, 'unknown']);
    await expect(auditOf(user, principal.actor.id!)).resolves.toStrictEqual([
      { action: 'mcp.confirm_proposal', outcome: 'ok', detail: { created: 0, changed: 1 } },
      { action: 'mcp.remember_proposal', outcome: 'ok', detail: { replaced: false } },
      { action: 'mcp.undo_proposal', outcome: 'ok', detail: { undone: true } },
    ]);
  });
});
