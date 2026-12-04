/**
 * Deleting an account with ledger data (migration 20261203400001). Supabase Auth deletes users as a
 * role with no access to schema `nett`; the deferred balance check must still pass at commit.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, one } from '../../src/db.ts';
import type { Sql } from '../../src/db.ts';
import { asUser, createTestUser, deleteTestUsers, TEST_DATABASE_URL, testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

/** supabase_admin (superuser in the local/CI image) can act as supabase_auth_admin, the role Supabase Auth deletes users with. */
function adminSql(): Sql {
  const url = new URL(TEST_DATABASE_URL);
  url.username = 'supabase_admin';
  return createDb(url.toString(), { max: 1 });
}

describe('account deletion', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = adminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  it('cascades through balanced ledger data when deleted by a role without `nett` access', async () => {
    const user = await createTestUser('deleted');
    users.push(user);
    await asUser(user, async ({ tx }) => {
      const bank = one(
        await tx<{ id: string }[]>`
        insert into nett.accounts (kind, name, currency, bank_code) values ('bank', 'ComBank', 'LKR', 'combank') returning id`,
      ).id;
      const cat = one(await tx<{ id: string }[]>`select id from nett.accounts where name = 'Groceries'`).id;
      const txn = one(
        await tx<{ id: string }[]>`
        insert into nett.transactions (kind, state, source, purchase_date, description)
        values ('purchase', 'estimated', 'sms', '2026-11-17', 'SAMPLE MARKET') returning id`,
      ).id;
      await tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
               values (${txn}, ${bank}, -245000, 'LKR'), (${txn}, ${cat}, 245000, 'LKR')`;
    });
    await admin.begin(async (tx) => {
      await tx.unsafe('set local role supabase_auth_admin');
      await tx`delete from auth.users where id = ${user.userId}`;
    });
    const left = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.ledger_lines where owner_id = ${user.userId}`;
    expect(one(left).n).toBe(0);
  });

  it('keeps the balance helper out of reach of app users', async () => {
    const user = await createTestUser('prober');
    users.push(user);
    await expect(
      asUser(user, async ({ tx }) => tx`select nett.assert_txn_balanced(${crypto.randomUUID()})`),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
