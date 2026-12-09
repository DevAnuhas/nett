/**
 * The audited tool-call path against Postgres (ARCHITECTURE.md §8.3): one audit row per call with
 * its outcome, scope enforcement before anything runs, read tools in read-only transactions,
 * input validation, error mapping, and output shapes (formatted money) for every tool.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NettError } from '@nett/server';
import { AgentPrincipal, callTool } from '../../src/call.ts';
import type { ToolResult } from '../../src/call.ts';
import { TOOL_SCOPES } from '../../src/schemas.ts';
import { TOOL_NAMES } from '../../src/tools.ts';
import type { UseCases } from '../../src/tools.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { CASES } from '../cases.ts';
import { IDS, fakeUseCases, sampleUseCases } from './fakes.ts';

interface AuditRow {
  action: string;
  outcome: string;
  actor_type: string;
  actor_id: string | null;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
}

async function auditRows(user: TestUser, actorId: string): Promise<AuditRow[]> {
  const rows = await testSql()<AuditRow[]>`
    select action, outcome, actor_type::text, actor_id, target_type, target_id, detail
    from nett.audit_log where owner_id = ${user.userId} and actor_id = ${actorId} order by id`;
  return [...rows];
}

function principal(user: TestUser, scope: 'read' | 'read_write', id = crypto.randomUUID()): AgentPrincipal {
  return new AgentPrincipal({ type: 'agent_token', userId: user.userId, id, label: 'Test agent' }, scope);
}

function textOf(result: ToolResult): string {
  return result.content.map((c) => c.text).join('');
}

/** Top-level keys of each tool's structured result (descriptions promise these). */
const EXPECTED_KEYS: Record<(typeof TOOL_NAMES)[number], string[]> = {
  preview_bank_feed: [
    'status',
    'batchId',
    'sourceId',
    'accountId',
    'captureId',
    'captureHash',
    'previewFingerprint',
    'verifiedAsOf',
    'statementAnchorMatches',
    'coverage',
    'rows',
  ],
  apply_bank_feed: [
    'status',
    'batchId',
    'sourceId',
    'accountId',
    'captureId',
    'captureHash',
    'previewFingerprint',
    'appliedAt',
    'verifiedAsOf',
    'coverage',
    'rows',
  ],
  get_bank_feed_status: ['status', 'batchId'],
  get_balances: ['accounts', 'categories', 'incomeSources', 'people'],
  list_transactions: ['items', 'nextCursor'],
  get_spending: ['from', 'to', 'currency', 'total', 'groups'],
  get_review_queue: ['groups', 'singles', 'progress'],
  get_people_balances: ['people'],
  get_safe_to_spend: [
    'today',
    'overBy',
    'cycle',
    'provisional',
    'spendableBalance',
    'explanation',
    'state',
    'upcomingBills',
  ],
  get_goals: ['goals'],
  get_holdings: ['holdings'],
  get_import_status: ['trackFrom', 'imports', 'accounts'],
  list_memory: ['facts'],
  add_transaction: ['transaction'],
  resolve_question: ['questionId', 'transactionId', 'rule', 'autoResolvedQuestionIds'],
  resolve_group: ['groupKey', 'rule', 'resolvedQuestionIds', 'transactionIds'],
  add_rule: ['rule'],
  undo_rule: ['ruleId', 'revertedTransactionIds'],
  import_statement: ['import'],
  record_cash_count: ['countId', 'expected', 'counted', 'gap', 'transactionId'],
  attach_receipt: ['originalId', 'transactionId', 'created', 'joined'],
  settle_person: ['transaction'],
  set_plan: ['plan'],
  explain_question: ['proposalId', 'version', 'understood', 'followUp', 'preview', 'remember'],
  answer_proposal: ['proposalId', 'version', 'understood', 'followUp', 'preview', 'remember'],
  confirm_proposal: ['proposalId', 'created', 'changed', 'undo'],
  undo_proposal: ['proposalId', 'undone', 'voided', 'restored', 'archivedPeople'],
  remember_proposal: [
    'id',
    'fact',
    'originalWords',
    'merchant',
    'people',
    'split',
    'source',
    'createdAt',
    'updatedAt',
    'replaced',
  ],
};

function structuredKeys(result: ToolResult): string[] {
  return Object.keys(result.structuredContent ?? {}).toSorted();
}

describe('callTool', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('mcp-call');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await deleteTestUsers(user);
  });

  it('runs a read tool, formats money and writes one ok audit row', async () => {
    const agent = principal(user, 'read');
    const result = await callTool({ sql: testSql(), useCases: sampleUseCases() }, agent, 'get_balances', {});
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      accounts: [
        {
          name: 'Sample Bank savings',
          balances: [{ minor: 4_200_000, currency: 'LKR', formatted: 'Rs 42,000.00' }],
        },
      ],
      categories: [{ id: IDS.category, name: 'Eating out' }],
      people: [{ id: IDS.person, name: 'Sample Friend' }],
    });
    expect(JSON.parse(textOf(result))).toStrictEqual(result.structuredContent);
    await expect(auditRows(user, agent.actor.id!)).resolves.toStrictEqual([
      {
        action: 'mcp.get_balances',
        outcome: 'ok',
        actor_type: 'agent_token',
        actor_id: agent.actor.id,
        target_type: null,
        target_id: null,
        detail: {},
      },
    ]);
  });

  it('denies a write tool to a read token before it runs, and audits the denial', async () => {
    const agent = principal(user, 'read');
    const addTransaction = vi.fn<() => Promise<never>>();
    const useCases = fakeUseCases({ entries: { addTransaction } });
    const result = await callTool(
      { sql: testSql(), useCases },
      agent,
      'add_transaction',
      CASES.add_transaction.good[0],
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('permission_denied');
    expect(addTransaction).not.toHaveBeenCalled();
    await expect(auditRows(user, agent.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.add_transaction', outcome: 'denied', detail: { error: 'permission_denied' } },
    ]);
  });

  it('denies every write tool to a read token', async () => {
    const agent = principal(user, 'read');
    const writes = TOOL_NAMES.filter((n) => TOOL_SCOPES[n] === 'read_write');
    const results = await Promise.all(
      writes.map(async (name) =>
        callTool({ sql: testSql(), useCases: sampleUseCases() }, agent, name, CASES[name].good[0]),
      ),
    );
    expect(results.map((r) => [r.isError, textOf(r).startsWith('Error (permission_denied)')])).toStrictEqual(
      writes.map(() => [true, true]),
    );
    const rows = await auditRows(user, agent.actor.id!);
    expect(rows.map((r) => r.outcome)).toStrictEqual(writes.map(() => 'denied'));
  });

  it('rejects invalid input without running the use-case, and audits it', async () => {
    const agent = principal(user, 'read_write');
    const listTransactions = vi.fn<() => Promise<never>>();
    const result = await callTool(
      { sql: testSql(), useCases: fakeUseCases({ transactions: { listTransactions } }) },
      agent,
      'list_transactions',
      { limit: 500 },
    );
    expect([result.isError, textOf(result).startsWith('Error (invalid_input)')]).toStrictEqual([true, true]);
    expect(textOf(result)).toContain('limit');
    expect(listTransactions).not.toHaveBeenCalled();
    await expect(auditRows(user, agent.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.list_transactions', outcome: 'error', detail: { error: 'invalid_input' } },
    ]);
  });

  it('audits unknown tools', async () => {
    const agent = principal(user, 'read_write');
    const result = await callTool(
      { sql: testSql(), useCases: sampleUseCases() },
      agent,
      'delete_everything',
      {},
    );
    expect(textOf(result)).toContain('unknown tool');
    await expect(auditRows(user, agent.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.unknown_tool', outcome: 'error', detail: { tool: 'delete_everything' } },
    ]);
  });

  it('runs read tools read-only even for a read_write token', async () => {
    const agent = principal(user, 'read_write');
    const useCases = fakeUseCases({
      goals: {
        getGoals: async ({ tx }) => {
          await tx`insert into nett.projects (name) values ('Sneaky write')`;
          return [];
        },
      },
    });
    const result = await callTool({ sql: testSql(), useCases }, agent, 'get_goals', {});
    expect(textOf(result)).toContain('permission_denied');
    const projects =
      await testSql()`select 1 from nett.projects where owner_id = ${user.userId} and name = 'Sneaky write'`;
    expect(projects).toHaveLength(0);
    await expect(auditRows(user, agent.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.get_goals', outcome: 'denied', detail: { error: '25006' } },
    ]);
  });

  it('records the target of a write and passes source agent through', async () => {
    const agent = principal(user, 'read_write');
    const addTransaction = vi.fn<UseCases['entries']['addTransaction']>(
      sampleUseCases().entries.addTransaction,
    );
    const useCases = { ...sampleUseCases(), entries: { ...sampleUseCases().entries, addTransaction } };
    const result = await callTool(
      { sql: testSql(), useCases, appUrl: 'https://nett.example.test/' },
      agent,
      'add_transaction',
      CASES.add_transaction.good[0],
    );
    expect(addTransaction.mock.calls[0]?.[1]).toMatchObject({ source: 'agent', description: 'Lunch' });
    expect(result.structuredContent).toMatchObject({
      transaction: { id: IDS.txn, link: `https://nett.example.test/timeline?t=${IDS.txn}` },
    });
    await expect(auditRows(user, agent.actor.id!)).resolves.toMatchObject([
      { action: 'mcp.add_transaction', outcome: 'ok', target_type: 'transaction', target_id: IDS.txn },
    ]);
  });

  it('answers a group: one call, the answer without saveAsRule, one audit row with the count', async () => {
    const agent = principal(user, 'read_write');
    const answerGroup = vi.fn<UseCases['review']['answerGroup']>(sampleUseCases().review.answerGroup);
    const useCases = { ...sampleUseCases(), review: { ...sampleUseCases().review, answerGroup } };
    const result = await callTool({ sql: testSql(), useCases }, agent, 'resolve_group', {
      groupKey: 'm:debit:SAMPLE CAFE',
      custom: { type: 'categorize', categoryId: IDS.category },
    });
    expect([result.isError, answerGroup.mock.calls.map((c) => c[1])]).toStrictEqual([
      undefined,
      [
        {
          groupKey: 'm:debit:SAMPLE CAFE',
          answer: { custom: { type: 'categorize', categoryId: IDS.category } },
        },
      ],
    ]);
    await expect(auditRows(user, agent.actor.id!)).resolves.toMatchObject([
      {
        action: 'mcp.resolve_group',
        outcome: 'ok',
        target_type: 'rule',
        target_id: IDS.rule,
        detail: { count: 2 },
      },
    ]);
  });

  it('answers a group by option with the question it was read from', async () => {
    const agent = principal(user, 'read_write');
    const answerGroup = vi.fn<UseCases['review']['answerGroup']>(sampleUseCases().review.answerGroup);
    const useCases = { ...sampleUseCases(), review: { ...sampleUseCases().review, answerGroup } };
    const [result, missing] = [
      await callTool({ sql: testSql(), useCases }, agent, 'resolve_group', {
        groupKey: 'm:debit:SAMPLE CAFE',
        questionId: IDS.question,
        optionId: 'a',
      }),
      await callTool({ sql: testSql(), useCases }, agent, 'resolve_group', {
        groupKey: 'm:debit:SAMPLE CAFE',
        optionId: 'a',
      }),
    ];
    expect({
      ok: result.isError,
      sent: answerGroup.mock.calls.map((c) => c[1]),
      missing: textOf(missing).startsWith('Error (invalid_input)'),
    }).toStrictEqual({
      ok: undefined,
      sent: [{ groupKey: 'm:debit:SAMPLE CAFE', questionId: IDS.question, answer: { optionId: 'a' } }],
      missing: true,
    });
  });

  it('lists groups first in the review queue, totals formatted, with progress', async () => {
    const agent = principal(user, 'read');
    const result = await callTool(
      { sql: testSql(), useCases: sampleUseCases() },
      agent,
      'get_review_queue',
      {},
    );
    expect(result.structuredContent).toMatchObject({
      groups: [
        {
          key: 'm:debit:SAMPLE CAFE',
          count: 2,
          total: { minor: 170_000, currency: 'LKR', formatted: 'Rs 1,700.00' },
          sample: [{ id: IDS.txn }],
        },
      ],
      singles: [{ id: IDS.question }],
      progress: { taught: 1, total: 2 },
    });
  });

  it('maps use-case errors to plain messages and audits them as errors', async () => {
    const agent = principal(user, 'read_write');
    const failures: [unknown, string][] = [
      [new NettError('not_found', 'question not found'), 'Error (not_found): question not found'],
      [new NettError('conflict', 'question already answered'), 'Error (conflict): question already answered'],
      [new NettError('not_implemented', 'x'), 'Error (not_implemented): This tool is not available yet.'],
      [
        Object.assign(new Error('violates check constraint "secret_detail"'), { code: '23514' }),
        'Error (invalid_input): Nett refused this change: it would break a ledger rule.',
      ],
      [
        new Error('connection string postgres://user:pw@host'),
        'Error (internal): Something went wrong in Nett. Try again later.',
      ],
    ];
    const texts = await Promise.all(
      failures.map(async ([error]) => {
        const useCases = fakeUseCases({
          review: {
            answerQuestion: async () => {
              throw error;
            },
          },
        });
        return textOf(
          await callTool(
            { sql: testSql(), useCases },
            agent,
            'resolve_question',
            CASES.resolve_question.good[0],
          ),
        );
      }),
    );
    expect(texts).toStrictEqual(failures.map(([, text]) => text));
    const rows = await auditRows(user, agent.actor.id!);
    expect(rows.map((r) => r.outcome).toSorted()).toStrictEqual([
      'error',
      'error',
      'error',
      'error',
      'error',
    ]);
  });

  it.each(TOOL_NAMES)('%s returns its documented top-level shape with formatted money', async (name) => {
    const agent = principal(user, 'read_write');
    const result = await callTool(
      { sql: testSql(), useCases: sampleUseCases() },
      agent,
      name,
      CASES[name].good[0],
    );
    expect(result.isError).toBeUndefined();
    expect(structuredKeys(result)).toStrictEqual(EXPECTED_KEYS[name].toSorted());
    expect(textOf(result)).not.toMatch(/"minor":-?\d+,"currency":"[A-Z]{3}"\}/u);
  });
});
