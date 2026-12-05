/**
 * list_memory through the real MCP handler and the real use-case (docs/ai.md §10.5): any token reads
 * the owner's facts, exactly as ai.listMemory gives them, audited as mcp.list_memory with a count
 * and no words; another owner's token sees none of them; editing and deleting memory are not tools.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentToken } from '@nett/server/access.ts';
import { listMemory } from '@nett/server/ai.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { evenSplit, insertFact, seedSubject } from '../../../server/test/db/ai/ai-kit.ts';
import { RESOURCE, call } from './mcp-kit.ts';

function handler() {
  return createNettMcpHandler({
    sql: testSql(),
    resourceUrl: RESOURCE,
    authorizationServer: null,
    oauth: null,
  });
}

async function token(user: TestUser, scope: 'read' | 'read_write') {
  return asUser(user, async (ctx) => createAgentToken(ctx, { name: 'Sample agent', scope }));
}

describe('list_memory', () => {
  let owner: TestUser;
  let stranger: TestUser;

  beforeAll(async () => {
    owner = await createTestUser('mcp-memory');
    stranger = await createTestUser('mcp-memory-stranger');
    await asUser(owner, async (ctx) => {
      const subject = await seedSubject(ctx);
      await insertFact(ctx, { split: evenSplit(subject), people: [subject.ama] });
    });
  });

  afterAll(async () => {
    await deleteTestUsers(owner, stranger);
  });

  it("gives a read-only token the owner's facts as the use-case lists them, audited with a count only", async () => {
    const { token: secret, item } = await token(owner, 'read');
    const result = await call(handler(), secret, 'list_memory', {});
    const expected = await asUser(owner, async (ctx) => listMemory(ctx));
    const audit = await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
      select action, outcome, detail from nett.audit_log where owner_id = ${owner.userId} and actor_id = ${item.id}`;
    expect({
      isError: result.isError,
      facts: result.structured.facts,
      audit: [...audit],
    }).toStrictEqual({
      isError: false,
      facts: expected,
      audit: [{ action: 'mcp.list_memory', outcome: 'ok', detail: { count: 1 } }],
    });
    expect(expected).toHaveLength(1);
  });

  it("shows another owner's token none of them", async () => {
    const { token: secret } = await token(stranger, 'read_write');
    const result = await call(handler(), secret, 'list_memory', {});
    expect([result.isError, result.structured.facts]).toStrictEqual([false, []]);
  });

  it('has no tool that edits or deletes what Nett remembers', async () => {
    const { token: secret } = await token(owner, 'read_write');
    const before = await asUser(owner, async (ctx) => listMemory(ctx));
    const edits = await Promise.all(
      ['update_memory_fact', 'delete_memory_fact'].flatMap((name) =>
        before.map(async (f) =>
          call(handler(), secret, name, { factId: f.id, fact: 'Changed by an agent.' }),
        ),
      ),
    );
    const after = await asUser(owner, async (ctx) => listMemory(ctx));
    expect({
      refused: edits.map((e) => e.isError),
      fact: after.map((f) => f.fact),
    }).toStrictEqual({ refused: [true, true], fact: ['Sample Cafe lunches are split equally with Ama.'] });
  });
});
