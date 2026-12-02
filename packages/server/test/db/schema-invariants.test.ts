/**
 * Database-level invariants from migration 0001 (ARCHITECTURE.md §3.5), exercised through the
 * real withUser path so RLS and the role switch apply exactly as in production.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { one } from '../../src/db.ts';
import type { Ctx } from '../../src/db.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from './helpers.ts';
import type { TestUser } from './helpers.ts';

async function placeId(ctx: Ctx, name: string): Promise<string> {
  const rows = await ctx.tx<{ id: string }[]>`select id from nett.accounts where name = ${name}`;
  return one(rows, `place ${name}`).id;
}

async function createBank(ctx: Ctx): Promise<string> {
  const rows = await ctx.tx<{ id: string }[]>`
    insert into nett.accounts (kind, name, currency, bank_code) values ('bank', 'ComBank savings', 'LKR', 'combank')
    returning id`;
  return one(rows).id;
}

async function postPurchase(ctx: Ctx, bankId: string, categoryId: string, amounts: [number, number]) {
  const txn = await ctx.tx<{ id: string }[]>`
    insert into nett.transactions (kind, state, source, purchase_date, description)
    values ('purchase', 'estimated', 'sms', '2026-11-17', 'SAMPLE CAFE') returning id`;
  const { id } = one(txn);
  await ctx.tx`
    insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
    values (${id}, ${bankId}, ${amounts[0]}, 'LKR'), (${id}, ${categoryId}, ${amounts[1]}, 'LKR')`;
  return id;
}

async function clearedPurchase(user: TestUser) {
  return asUser(user, async (ctx) => {
    const bank = await createBank(ctx);
    const cat = await placeId(ctx, 'Eating out');
    const txnId = await postPurchase(ctx, bank, cat, [-85_000, 85_000]);
    const fp = crypto.randomUUID();
    const orig = await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
      values ('statement', ${fp}, ${`${user.userId}/s.csv`}, now(), 'test') returning id`;
    const imp = await ctx.tx<{ id: string }[]>`
      insert into nett.statement_imports (original_id, account_id, bank_code, format, status)
      values (${orig[0]!.id}, ${bank}, 'combank', 'combank-csv-v1', 'reconciled') returning id`;
    const row = await ctx.tx<{ id: string }[]>`
      insert into nett.statement_rows (import_id, account_id, seq, txn_date, description, amount_minor, balance_minor, fingerprint, outcome)
      values (${imp[0]!.id}, ${bank}, 0, '2026-11-18', 'PURCHASE SAMPLE CAFE', -85000, 0, ${fp}, 'matched') returning id`;
    await ctx.tx`update nett.ledger_lines set clear_state = 'cleared', statement_row_id = ${row[0]!.id}, cleared_on = '2026-11-18'
                 where account_id = ${bank}`;
    await ctx.tx`update nett.transactions set state = 'confirmed' where id = ${txnId}`;
    return { bank, cat, txnId, originalId: orig[0]!.id };
  });
}

describe('schema invariants', () => {
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('alice');
    bob = await createTestUser('bob');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('bootstraps system places and default categories for a new user', async () => {
    const roles = await asUser(
      alice,
      async ({ tx }) =>
        tx<
          { system_role: string }[]
        >`select system_role from nett.accounts where system_role is not null order by 1`,
    );
    expect(roles.map((r) => r.system_role)).toStrictEqual([
      'asset_sales',
      'bank_fees',
      'cash_untracked',
      'cash_wallet',
      'fx_clearing',
      'in_transit',
      'interest',
      'opening_balances',
      'other_income',
      'tax',
      'unassigned_payment',
      'uncategorised',
      'unidentified',
    ]);
  });

  it('commits a balanced transaction and marks the bank line pending', async () => {
    const state = await asUser(alice, async (ctx) => {
      const bank = await createBank(ctx);
      const cat = await placeId(ctx, 'Eating out');
      await postPurchase(ctx, bank, cat, [-85_000, 85_000]);
      const rows = await ctx.tx<{ clear_state: string; balance: string }[]>`
        select l.clear_state, b.balance_minor::text as balance
        from nett.ledger_lines l join nett.account_balances b on b.account_id = l.account_id
        where l.account_id = ${bank}`;
      return rows[0];
    });
    expect(state).toStrictEqual({ clear_state: 'pending', balance: '-85000' });
  });

  it('rejects a transaction whose lines do not sum to zero, at commit', async () => {
    await expect(
      asUser(alice, async (ctx) => {
        const bank = await createBank(ctx);
        const cat = await placeId(ctx, 'Groceries');
        await postPurchase(ctx, bank, cat, [-100, 99]);
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects a transaction with a single line', async () => {
    await expect(
      asUser(alice, async (ctx) => {
        const cat = await placeId(ctx, 'Groceries');
        const txn = await ctx.tx<{ id: string }[]>`
          insert into nett.transactions (kind, state, source, purchase_date, description)
          values ('other', 'estimated', 'manual', '2026-11-17', 'lonely') returning id`;
        await ctx.tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
                     values (${txn[0]!.id}, ${cat}, 100, 'LKR')`;
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects a line in the wrong currency for an asset place', async () => {
    await expect(
      asUser(alice, async (ctx) => {
        const bank = await createBank(ctx);
        const cat = await placeId(ctx, 'Groceries');
        const txn = await ctx.tx<{ id: string }[]>`
          insert into nett.transactions (kind, state, source, purchase_date, description)
          values ('purchase', 'estimated', 'sms', '2026-11-17', 'X') returning id`;
        await ctx.tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
                     values (${txn[0]!.id}, ${bank}, -350, 'USD'), (${txn[0]!.id}, ${cat}, 350, 'USD')`;
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it("isolates users: bob sees none of alice's rows", async () => {
    const counts = await asUser(bob, async ({ tx }) => {
      const t = await tx<
        { n: number }[]
      >`select count(*)::int as n from nett.transactions where owner_id = ${alice.userId}`;
      const a = await tx<
        { n: number }[]
      >`select count(*)::int as n from nett.accounts where owner_id = ${alice.userId}`;
      return [t[0]!.n, a[0]!.n];
    });
    expect(counts).toStrictEqual([0, 0]);
  });

  it("stops bob attaching a line to alice's place (composite FK)", async () => {
    const aliceBank = await asUser(alice, async (ctx) => createBank(ctx));
    await expect(
      asUser(bob, async (ctx) => {
        const cat = await placeId(ctx, 'Groceries');
        const txn = await ctx.tx<{ id: string }[]>`
          insert into nett.transactions (kind, state, source, purchase_date, description)
          values ('purchase', 'estimated', 'manual', '2026-11-17', 'X') returning id`;
        await ctx.tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
                     values (${txn[0]!.id}, ${aliceBank}, -100, 'LKR'), (${txn[0]!.id}, ${cat}, 100, 'LKR')`;
      }),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('cannot insert rows owned by someone else', async () => {
    await expect(
      asUser(
        bob,
        async ({ tx }) => tx`insert into nett.projects (owner_id, name) values (${alice.userId}, 'x')`,
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('blocks writes in a read-only (read-scoped) transaction', async () => {
    await expect(
      asUser(alice, async ({ tx }) => tx`insert into nett.projects (name) values ('x')`, {
        actor: { type: 'agent_token', scope: 'read' },
      }),
    ).rejects.toMatchObject({ code: '25006' });
  });

  describe('statement-backed lines', () => {
    it('cannot change the amount of a cleared line', async () => {
      const { bank } = await clearedPurchase(alice);
      await expect(
        asUser(
          alice,
          async ({ tx }) => tx`update nett.ledger_lines set amount_minor = -1 where account_id = ${bank}`,
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('cannot void a statement-backed transaction', async () => {
      const { txnId } = await clearedPurchase(alice);
      await expect(
        asUser(
          alice,
          async ({ tx }) =>
            tx`update nett.transactions set state = 'void', void_reason = 'x' where id = ${txnId}`,
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('can still re-categorise the other side', async () => {
      const { txnId, cat } = await clearedPurchase(alice);
      const moved = await asUser(alice, async (ctx) => {
        const groceries = await placeId(ctx, 'Groceries');
        const res = await ctx.tx`update nett.ledger_lines set account_id = ${groceries}
                                 where transaction_id = ${txnId} and account_id = ${cat}`;
        return res.count;
      });
      expect(moved).toBe(1);
    });

    it('never deletes originals', async () => {
      const { originalId } = await clearedPurchase(alice);
      await expect(
        asUser(alice, async ({ tx }) => tx`delete from nett.originals where id = ${originalId}`),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it('still lets an account deletion cascade through everything', async () => {
      const carol = await createTestUser('carol');
      await clearedPurchase(carol);
      await deleteTestUsers(carol);
      const left = await testSql()<{ n: number }[]>`
        select count(*)::int as n from nett.transactions where owner_id = ${carol.userId}`;
      expect(left[0]!.n).toBe(0);
    });
  });
});
