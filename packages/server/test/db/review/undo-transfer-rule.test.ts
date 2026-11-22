/**
 * Review probe (security/money review): a rule whose action moves money to one of the user's own
 * money places (a `transfer` to an investment or another bank) files transactions whose lines are
 * all money lines. Undoing that rule must send them back to Unidentified (§6.3 Undo). Before the
 * fix, undo threw "this transaction has nothing to classify" and rolled back: the rule could never
 * be undone and kept filing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importStatement } from '../../../src/imports.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { addRule, undoRule } from '../../../src/review.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, linesOf, NOW, transactionsOf } from '../engine/helpers.ts';
import { sms, statementFile, testBank } from '../engine/testbank.ts';

describe('review: undoing a transfer rule', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('sends what a transfer rule filed back to Unidentified', async () => {
    const user = await createTestUser('rev-undo-xfer');
    users.push(user);
    const account = '8000000991';
    await createBank(user, { name: 'Undo savings', aliases: [{ kind: 'account_number', value: account }] });
    const mmf = await asUser(user, async (ctx) => {
      const [row] = await ctx.tx<{ id: string }[]>`
        insert into nett.accounts (kind, name, currency) values ('investment', 'Sample MMF', 'LKR') returning id`;
      return row!.id;
    });
    const bytes = statementFile({
      account,
      opening: 10_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'TRANSFER SAMPLE CAPITAL', amount: -2_000_000 }],
    });
    await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, { fileName: 'nov.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    const rule = await asUser(
      user,
      async (ctx) =>
        addRule(ctx, {
          matchField: 'description',
          matchOp: 'contains',
          pattern: 'SAMPLE CAPITAL',
          action: { type: 'transfer', toAccountId: mmf },
          applyToExisting: true,
        }),
      { now: NOW },
    );
    const all = await transactionsOf(user);
    const txn = all.find((t) => t.description.includes('SAMPLE CAPITAL'));
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['Undo savings', -2_000_000],
      ['Sample MMF', 2_000_000],
    ]);

    const undone = await asUser(user, async (ctx) => undoRule(ctx, rule.id), { now: NOW });
    expect(undone.revertedTransactionIds).toStrictEqual([txn!.id]);
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['Undo savings', -2_000_000],
      ['Unidentified money', 2_000_000],
    ]);
  });

  it("leaves a transfer the other bank's statement confirmed, and still undoes the rule", async () => {
    const user = await createTestUser('rev-undo-xfer2');
    users.push(user);
    await createBank(user, { name: 'From bank', aliases: [{ kind: 'account_suffix', value: '0001' }] });
    const to = await createBank(user, {
      name: 'To bank',
      aliases: [{ kind: 'account_number', value: '8000000992' }],
    });
    const rule = await asUser(
      user,
      async (ctx) =>
        addRule(ctx, {
          matchField: 'description',
          matchOp: 'contains',
          pattern: 'SAVINGS MOVE',
          action: { type: 'transfer', toAccountId: to },
          applyToExisting: false,
        }),
      { now: NOW },
    );
    await asUser(
      user,
      async (ctx) =>
        ingestSms(ctx, {
          text: sms({
            type: 'transfer',
            acct: '0001',
            amount: '5000.00',
            ccy: 'LKR',
            ref: 'SAVINGS MOVE',
            at: '2026-11-10T10:00:00+05:30',
          }),
          sender: 'TESTBANK',
          receivedAt: '2026-11-10T10:00:05+05:30',
          via: 'test',
        }),
      { now: NOW },
    );
    const all = await transactionsOf(user);
    const txn = all.find((t) => t.description.includes('SAVINGS MOVE'));
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['From bank', -500_000],
      ['To bank', 500_000],
    ]);
    // The receiving bank's statement clears its side of the transfer.
    const bytes = statementFile({
      account: '8000000992',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-10', desc: 'TRANSFER FROM BANK', amount: 500_000 }],
    });
    const imported = await asUser(
      user,
      async (ctx) => importStatement(ctx, { fileName: 'to.txt', bytes, mimeType: 'text/plain', via: 'test' }),
      { now: NOW },
    );
    expect(imported.summary).toMatchObject({ matchedEstimates: 1 });

    const undone = await asUser(user, async (ctx) => undoRule(ctx, rule.id), { now: NOW });
    expect(undone.revertedTransactionIds).toStrictEqual([]);
    await expect(linesOf(user, txn!.id)).resolves.toStrictEqual([
      ['From bank', -500_000],
      ['To bank', 500_000],
    ]);
    const rules = await asUser(
      user,
      async (ctx) => ctx.tx<{ active: boolean }[]>`select active from nett.rules where id = ${rule.id}`,
    );
    expect(rules.map((r) => r.active)).toStrictEqual([false]);
  });
});
