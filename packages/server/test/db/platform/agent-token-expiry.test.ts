/**
 * Agent token expiry from the web (parity with the iPhone app, owner 4 Dec): Settings offers Never,
 * After 30 days, After 90 days and After a year, and the Server Action calls
 * access.createAgentToken through audited('web.create_agent_token'). The server stores the day and
 * stops resolving the token from that instant; the list carries it so Settings can say it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentToken, listAgentTokens } from '../../../src/access.ts';
import type { CreatedSecret, AgentTokenView } from '../../../src/contracts.ts';
import { resolveAgentToken } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { asWeb, webAudit } from '../web-path.ts';
import { outcomes } from './outcomes.ts';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

async function createOnWeb(
  user: TestUser,
  input: { name: string; scope: 'read' | 'read_write'; expiresInDays: number | null },
  now?: Date,
): Promise<CreatedSecret<AgentTokenView>> {
  return asWeb(
    user,
    {
      action: 'create_agent_token',
      detail: { scope: input.scope },
      target: (r) => ({ type: 'agent_token', id: r.item.id }),
      now,
    },
    async (ctx) => createAgentToken(ctx, input),
  );
}

describe('agent token expiry from the web', () => {
  const users: TestUser[] = [];

  async function owner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('sets the day each choice stops it, from the request clock, and lists it', async () => {
    const user = await owner('expiry-choices');
    const now = new Date('2026-12-04T04:30:00.000Z');
    const choices = [
      ['Agent for good', null],
      ['Agent for a month', 30],
      ['Agent for a quarter', 90],
      ['Agent for a year', 365],
    ] as const;
    const made = await Promise.all(
      choices.map(async ([name, days]) =>
        createOnWeb(user, { name, scope: 'read', expiresInDays: days }, now),
      ),
    );
    expect(made.map((m) => m.item.expiresAt)).toStrictEqual([
      null,
      '2027-01-03T04:30:00.000Z',
      '2027-03-04T04:30:00.000Z',
      '2027-12-04T04:30:00.000Z',
    ]);
    const listed = await asUser(user, async (ctx) => listAgentTokens(ctx));
    expect(new Map(listed.map((t) => [t.id, t.expiresAt]))).toStrictEqual(
      new Map(made.map((m) => [m.item.id, m.item.expiresAt])),
    );
    const audit = await webAudit(user, 'create_agent_token');
    expect(audit).toHaveLength(4);
    expect(new Set(audit.map((a) => a.targetId))).toStrictEqual(new Set(made.map((m) => m.item.id)));
    for (const row of audit) {
      expect(row).toMatchObject({ outcome: 'ok', targetType: 'agent_token', detail: { scope: 'read' } });
    }
  });

  it('works until its expiry and not from that instant; the list still shows it', async () => {
    const user = await owner('expiry-edge');
    // Made 30 days ago less five minutes: still working. Made 30 days and a minute ago: just
    // expired. Minutes, not seconds, either side: resolution reads the database's clock, and a
    // container's clock can drift from this process's.
    const live = await createOnWeb(
      user,
      { name: 'Minutes left', scope: 'read_write', expiresInDays: 30 },
      new Date(Date.now() - 30 * DAY + 5 * MINUTE),
    );
    const gone = await createOnWeb(
      user,
      { name: 'Just expired', scope: 'read_write', expiresInDays: 30 },
      new Date(Date.now() - 30 * DAY - MINUTE),
    );
    await expect(resolveAgentToken(testSql(), live.token)).resolves.toMatchObject({ tokenId: live.item.id });
    await expect(resolveAgentToken(testSql(), gone.token)).resolves.toBeNull();
    const listed = await asUser(user, async (ctx) => listAgentTokens(ctx));
    expect(listed.find((t) => t.id === gone.item.id)).toMatchObject({
      revokedAt: null,
      expiresAt: gone.item.expiresAt,
    });
  });

  it('refuses an expiry outside 1 to 365 days, audits it, and makes nothing', async () => {
    const user = await owner('expiry-bad');
    const results = await outcomes(
      [0, 366, 1.5].map(async (days) =>
        createOnWeb(user, { name: 'Bad', scope: 'read', expiresInDays: days }),
      ),
    );
    expect(results).toStrictEqual(['invalid_input', 'invalid_input', 'invalid_input']);
    await expect(asUser(user, async (ctx) => listAgentTokens(ctx))).resolves.toStrictEqual([]);
    const audit = await webAudit(user, 'create_agent_token');
    expect(audit.map((a) => [a.outcome, a.detail])).toStrictEqual(
      results.map(() => ['error', { scope: 'read', error: 'invalid_input' }]),
    );
  });

  describe('the demo workspace', () => {
    let demo: TestUser;

    beforeAll(async () => {
      demo = await owner('expiry-demo');
      await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    });

    it('refuses a token with an expiry too, audited as denied', async () => {
      await expect(
        createOnWeb(demo, { name: 'Demo agent', scope: 'read', expiresInDays: 30 }),
      ).rejects.toMatchObject({ code: 'permission_denied' });
      const audit = await webAudit(demo, 'create_agent_token');
      expect(audit.map((a) => a.outcome)).toStrictEqual(['denied']);
    });
  });

  it('keeps the expiry private to its owner', async () => {
    const alice = await owner('expiry-alice');
    const bob = await owner('expiry-bob');
    const { item } = await createOnWeb(alice, { name: 'Alice agent', scope: 'read', expiresInDays: 90 });
    const bobs = await asUser(bob, async (ctx) => listAgentTokens(ctx));
    expect(bobs.map((t) => t.id)).not.toContain(item.id);
  });
});
