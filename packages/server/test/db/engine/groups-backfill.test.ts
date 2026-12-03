/**
 * The one-off question-groups backfill (scripts/backfill-question-groups.ts): keys questions raised
 * before the migration, and a second run changes nothing. Only this file's user is touched.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { backfillQuestionGroups } from '../../../../../scripts/backfill-question-groups.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, NOW } from './helpers.ts';
import { statementFile, testBank } from './testbank.ts';

async function keysOf(user: TestUser): Promise<(string | null)[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ group_key: string | null }[]>`
      select q.group_key from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open' order by t.purchase_date, t.id`;
    return rows.map((r) => r.group_key);
  });
}

describe('question groups backfill', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('keys open questions that have no key, once (idempotent), for the owners asked', async () => {
    const user = await createTestUser('grp-backfill');
    users.push(user);
    await createBank(user, {
      name: 'Test savings',
      aliases: [{ kind: 'account_number', value: '8000000001' }],
    });
    const bytes = statementFile({
      account: '8000000001',
      opening: 10_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [
        { date: '2026-11-03', desc: 'PURCHASE SAMPLE CAFE', amount: -85_000 },
        { date: '2026-11-10', desc: 'PURCHASE SAMPLE CAFE', amount: -92_000 },
        { date: '2026-11-12', desc: 'PURCHASE SAMPLE BOOKS', amount: -10_000 },
      ],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const keyed = await keysOf(user);
    // As before the migration: no keys.
    await asUser(user, async (ctx) => ctx.tx`update nett.questions set group_key = null`);
    const first = await backfillQuestionGroups(testSql(), [user.userId]);
    const restored = await keysOf(user);
    const second = await backfillQuestionGroups(testSql(), [user.userId]);
    const audits = await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
      select action, outcome, detail from nett.audit_log
      where owner_id = ${user.userId} and action = 'system.backfill_question_groups'`;
    // Audited once: the second run changed nothing.
    expect([...audits]).toStrictEqual([
      { action: 'system.backfill_question_groups', outcome: 'ok', detail: { rekeyed: 3 } },
    ]);
    expect([keyed, first, restored, second]).toStrictEqual([
      ['m:debit:SAMPLE CAFE', 'm:debit:SAMPLE CAFE', 'm:debit:SAMPLE BOOKS'],
      { owners: 1, rekeyed: 3, failed: 0 },
      keyed,
      { owners: 1, rekeyed: 0, failed: 0 },
    ]);
  });
});
