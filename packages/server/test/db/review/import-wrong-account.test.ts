/**
 * Review probe (security/money review): import_statement (MCP) and importStatement accept an
 * explicit accountId. Routing used to ignore the account number printed in the file and the bank
 * that produced it, so an agent that picked the wrong place reconciled one account's statement
 * into another, "verified to the cent".
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, NOW } from '../engine/helpers.ts';
import { statementFile, testBank } from '../engine/testbank.ts';

describe('review: explicit accountId on import', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  it('does not reconcile a statement of one account into another', async () => {
    const user = await createTestUser('rev-wrong-acct');
    users.push(user);
    await createBank(user, { name: 'First', aliases: [{ kind: 'account_number', value: '8000000551' }] });
    const second = await createBank(user, {
      name: 'Second',
      aliases: [{ kind: 'account_number', value: '8000000552' }],
    });
    const firstFile = statementFile({
      account: '8000000551',
      opening: 10_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'PURCHASE SAMPLE CAFE', amount: -150_000 }],
    });
    await expect(
      asUser(
        user,
        async (ctx) =>
          importStatement(ctx, {
            fileName: 'first.txt',
            bytes: firstFile,
            mimeType: 'text/plain',
            via: 'test',
            accountId: second,
          }),
        { now: NOW },
      ),
    ).rejects.toMatchObject({
      code: 'invalid_input',
      message: 'this statement is for •••• 0551 (First), not Second',
    });
  });

  it('refuses a statement from another bank than the chosen place', async () => {
    const user = await createTestUser('rev-wrong-bank');
    users.push(user);
    const other = await createBank(user, { name: 'Other bank', bankCode: 'otherbank' });
    const bytes = statementFile({
      account: '8000000553',
      opening: 10_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'PURCHASE SAMPLE CAFE', amount: -150_000 }],
    });
    await expect(
      asUser(
        user,
        async (ctx) =>
          importStatement(ctx, {
            fileName: 'x.txt',
            bytes,
            mimeType: 'text/plain',
            via: 'test',
            accountId: other,
          }),
        { now: NOW },
      ),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('still imports into the chosen place when the file names no other place', async () => {
    const user = await createTestUser('rev-right-acct');
    users.push(user);
    const place = await createBank(user, { name: 'Unaliased' });
    const bytes = statementFile({
      account: '8000000554',
      opening: 10_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'PURCHASE SAMPLE CAFE', amount: -150_000 }],
    });
    const result = await asUser(
      user,
      async (ctx) =>
        importStatement(ctx, {
          fileName: 'y.txt',
          bytes,
          mimeType: 'text/plain',
          via: 'test',
          accountId: place,
        }),
      { now: NOW },
    );
    expect(result.status).toBe('reconciled');
  });
});
