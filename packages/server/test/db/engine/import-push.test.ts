/**
 * Instant pushes from a statement import (contracts-5 §A): a question about a payment more than
 * 14 days before the import never pushes; it waits in the queue (and the digest). SMS questions are
 * unchanged. Each test owns its user.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, NOW } from './helpers.ts';
import { sms, statementFile, testBank } from './testbank.ts';

const ACCOUNT = '8000000001';

/** Each open question's payment date, urgency and whether it pushed, oldest payment first. */
async function pushes(user: TestUser): Promise<[string, boolean, boolean][]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ purchase_date: string; urgent: boolean; pushed: boolean }[]>`
      select t.purchase_date::text as purchase_date, q.urgent,
             exists (select 1 from nett.notifications n where n.dedupe_key = 'question:' || q.id) as pushed
      from nett.questions q join nett.transactions t on t.id = q.transaction_id
      where q.status = 'open' order by t.purchase_date, t.id`;
    return rows.map((r) => [r.purchase_date, r.urgent, r.pushed]);
  });
}

describe('instant pushes from a statement import', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await createBank(user, {
      name: 'Test savings',
      aliases: [
        { kind: 'account_number', value: ACCOUNT },
        { kind: 'card_last4', value: '1234' },
      ],
    });
    return user;
  }

  it('never pushes for a payment more than 14 days before the import; recent ones still do', async () => {
    const user = await setup('push-import');
    // NOW is 2 Dec 2026 in Colombo: 17 Nov is 15 days before, 18 Nov is 14.
    const bytes = statementFile({
      account: ACCOUNT,
      opening: 100_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [
        { date: '2026-11-01', desc: 'PURCHASE SAMPLE TV', amount: -2_500_000 },
        { date: '2026-11-17', desc: 'PURCHASE SAMPLE SOFA', amount: -4_000_000 },
        { date: '2026-11-18', desc: 'PURCHASE SAMPLE FRIDGE', amount: -3_000_000 },
        { date: '2026-11-26', desc: 'PURCHASE SAMPLE CAFE', amount: -5000 },
      ],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    // Still urgent (first in the queue), just no instant push.
    await expect(pushes(user)).resolves.toStrictEqual([
      ['2026-11-01', true, false],
      ['2026-11-17', true, false],
      ['2026-11-18', true, true],
      ['2026-11-26', false, false],
    ]);
  });

  it('leaves SMS questions as they were: an old purchase over the threshold still pushes', async () => {
    const user = await setup('push-sms');
    await asUser(
      user,
      async (ctx) =>
        ingestSms(ctx, {
          text: sms({
            type: 'purchase',
            card: '1234',
            amount: '25000.00',
            ccy: 'LKR',
            merchant: 'SAMPLE TV',
            at: '2026-11-01T10:00:00+05:30',
          }),
          sender: 'TESTBANK',
          receivedAt: '2026-11-01T10:00:10+05:30',
          via: 'test',
        }),
      { now: NOW },
    );
    await expect(pushes(user)).resolves.toStrictEqual([['2026-11-01', true, true]]);
  });
});
