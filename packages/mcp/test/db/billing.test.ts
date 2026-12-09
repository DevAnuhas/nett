/**
 * The subscription check on MCP's call path (docs/billing.md §4, D-173): off by default; with
 * enforcement on, every tool call needs access, refused as `Error (subscription_required): …` with a
 * structured error and audited as a denial, before any tool runs. Rows are written the way the server
 * writes them (the system path).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { billing } from '@nett/server';
import { writeEntitlement } from '@nett/server/system.ts';
import { AgentPrincipal, callTool, toolErrorResult } from '../../src/call.ts';
import type { ToolResult } from '../../src/call.ts';
import type { UseCases } from '../../src/tools.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { CASES } from '../cases.ts';
import { sampleUseCases } from './fakes.ts';

function principal(user: TestUser, scope: 'read' | 'read_write' = 'read_write'): AgentPrincipal {
  return new AgentPrincipal(
    { type: 'agent_token', userId: user.userId, id: crypto.randomUUID(), label: 'Test agent' },
    scope,
  );
}

function textOf(result: ToolResult): string {
  return result.content.map((c) => c.text).join('');
}

/** Use-cases that count how often get_balances ran. */
function counting(): { useCases: UseCases; runs: { n: number } } {
  const runs = { n: 0 };
  const sample = sampleUseCases();
  return {
    runs,
    useCases: {
      ...sample,
      accounts: {
        ...sample.accounts,
        getBalances: async (...args) => {
          runs.n += 1;
          return sample.accounts.getBalances(...args);
        },
      },
    },
  };
}

async function auditFor(user: TestUser, actorId: string | undefined) {
  return [
    ...(await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
      select action, outcome, detail from nett.audit_log
      where owner_id = ${user.userId} and actor_id = ${actorId ?? null} order by id`),
  ];
}

const REFUSED_TEXT = `Error (subscription_required): ${billing.SUBSCRIPTION_REQUIRED_MESSAGE}`;

describe('the subscription on MCP’s call path', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string, trial = false): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    if (trial) {
      await writeEntitlement(
        testSql(),
        user.userId,
        {
          active: true,
          periodType: 'trial',
          store: 'app_store',
          environment: 'sandbox',
          productId: null,
          expiresAt: new Date(Date.now() + 86_400_000),
          willRenew: true,
          billingIssue: false,
        },
        new Date(),
      );
    }
    return user;
  }

  it('runs tools for anyone while enforcement is off (the default)', async () => {
    const user = await person('mcp-bill-off');
    const { useCases, runs } = counting();
    const result = await callTool({ sql: testSql(), useCases }, principal(user), 'get_balances', {});
    expect(result.isError).toBeUndefined();
    expect(runs.n).toBe(1);
  });

  it('refuses a person without access before the tool runs, with a structured error', async () => {
    const user = await person('mcp-bill-none');
    const { useCases, runs } = counting();
    const result = await callTool(
      { sql: testSql(), useCases, requireSubscription: true },
      principal(user),
      'get_balances',
      {},
    );
    expect(runs.n).toBe(0);
    expect(result).toStrictEqual({
      content: [{ type: 'text', text: REFUSED_TEXT }],
      isError: true,
      structuredContent: {
        error: { code: 'subscription_required', message: billing.SUBSCRIPTION_REQUIRED_MESSAGE },
      },
    });
  });

  it('audits the refusal as a denial of the tool', async () => {
    const user = await person('mcp-bill-audit');
    const agent = principal(user);
    await callTool(
      { sql: testSql(), useCases: sampleUseCases(), requireSubscription: true },
      agent,
      'get_balances',
      {},
    );
    await expect(auditFor(user, agent.actor.id)).resolves.toStrictEqual([
      { action: 'mcp.get_balances', outcome: 'denied', detail: { error: 'subscription_required' } },
    ]);
  });

  it('runs tools for a person with access while enforcement is on', async () => {
    const user = await person('mcp-bill-trial', true);
    const { useCases, runs } = counting();
    const result = await callTool(
      { sql: testSql(), useCases, requireSubscription: true },
      principal(user),
      'get_balances',
      {},
    );
    expect(result.isError).toBeUndefined();
    expect(runs.n).toBe(1);
  });

  it('refuses the bank feed preview too, and writes no audit row for it (unaudited by design)', async () => {
    const user = await person('mcp-bill-preview');
    const agent = principal(user, 'read');
    const result = await callTool(
      { sql: testSql(), useCases: sampleUseCases(), requireSubscription: true },
      agent,
      'preview_bank_feed',
      CASES.preview_bank_feed.good[0],
    );
    expect(textOf(result)).toBe(REFUSED_TEXT);
    await expect(auditFor(user, agent.actor.id)).resolves.toStrictEqual([]);
  });

  it('answers an unknown tool, a read-only token and invalid input as before, without reading access', async () => {
    const user = await person('mcp-bill-order');
    const deps = { sql: testSql(), useCases: sampleUseCases(), requireSubscription: true };
    const unknown = await callTool(deps, principal(user), 'no_such_tool', {});
    const readOnly = await callTool(deps, principal(user, 'read'), 'add_rule', {});
    const invalid = await callTool(deps, principal(user), 'list_transactions', { limit: 0 });
    expect([unknown, readOnly, invalid].map((r) => textOf(r).split(':')[0])).toStrictEqual([
      'Error (not_found)',
      'Error (permission_denied)',
      'Error (invalid_input)',
    ]);
  });

  it('describes the refusal the same way when a use-case throws it', () => {
    expect(toolErrorResult(billing.subscriptionRequired())).toStrictEqual({
      content: [{ type: 'text', text: REFUSED_TEXT }],
      isError: true,
      structuredContent: {
        error: { code: 'subscription_required', message: billing.SUBSCRIPTION_REQUIRED_MESSAGE },
      },
    });
  });
});
