/**
 * audited() must log every call, including calls by read-scoped agents whose use-case
 * transaction is read-only (ARCHITECTURE.md §7.1, §8.3).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audited } from '../../../src/db.ts';
import type { Actor } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

async function auditRows(user: TestUser, action: string) {
  const rows = await testSql()<{ outcome: string; actor_type: string; detail: Record<string, unknown> }[]>`
    select outcome, actor_type::text, detail from nett.audit_log where owner_id = ${user.userId} and action = ${action}`;
  // A plain array (postgres.js returns a Result subclass, which toStrictEqual distinguishes).
  return [...rows];
}

describe('audited() with read-scoped actors', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser('audit-scope');
  });

  afterAll(async () => {
    await deleteTestUsers(user);
  });

  it('writes an ok audit row for a read-scoped agent whose use-case ran read-only', async () => {
    const actor: Actor = { type: 'agent_token', userId: user.userId, id: crypto.randomUUID(), scope: 'read' };
    const action = `test.read_ok.${crypto.randomUUID()}`;
    const result = await audited(testSql(), actor, { action }, async ({ tx }) => {
      const rows = await tx<{ transaction_read_only: string }[]>`show transaction_read_only`;
      return rows[0]!.transaction_read_only;
    });
    expect(result).toBe('on');
    const rows = await auditRows(user, action);
    expect(rows).toStrictEqual([{ outcome: 'ok', actor_type: 'agent_token', detail: {} }]);
  });

  it('writes a denied audit row when a read-scoped agent attempts a write', async () => {
    const actor: Actor = { type: 'oauth', userId: user.userId, id: 'client-x', scope: 'read' };
    const action = `test.read_write_attempt.${crypto.randomUUID()}`;
    await expect(
      audited(testSql(), actor, { action }, async ({ tx }) => {
        await tx`insert into nett.projects (name) values ('Nope')`;
      }),
    ).rejects.toMatchObject({ code: '25006' });
    const rows = await auditRows(user, action);
    expect(rows).toStrictEqual([{ outcome: 'denied', actor_type: 'oauth', detail: { error: '25006' } }]);
  });

  it('writes an error audit row with the NettError code', async () => {
    const actor: Actor = { type: 'agent_token', userId: user.userId, scope: 'read' };
    const action = `test.read_error.${crypto.randomUUID()}`;
    await expect(
      audited(testSql(), actor, { action }, async () => {
        throw new NettError('not_found', 'nope');
      }),
    ).rejects.toBeInstanceOf(NettError);
    const rows = await auditRows(user, action);
    expect(rows).toStrictEqual([
      { outcome: 'error', actor_type: 'agent_token', detail: { error: 'not_found' } },
    ]);
  });
});
