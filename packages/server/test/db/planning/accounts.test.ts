/** accounts.ts against Postgres through withUser (RLS applies). ARCHITECTURE.md §3.1-3.4, §5.5. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addAlias,
  archiveAccount,
  createAccount,
  getBalances,
  getPeopleBalances,
  listAccounts,
  updateAccount,
} from '../../../src/accounts.ts';
import type { AccountSummary } from '../../../src/contracts.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  insertPlace,
  placeByName,
  placeByRole,
  postTxn,
  reconcileUpTo,
  spend,
  unchecked,
} from './fixtures.ts';

const NOW = new Date('2026-12-02T06:00:00Z'); // 11:30 in Colombo
const at = { now: NOW };

function byName(list: AccountSummary[], name: string): AccountSummary {
  const found = list.find((a) => a.name === name);
  if (!found) throw new Error(`${name} not listed`);
  return found;
}

describe('accounts', () => {
  let alice: TestUser;
  let bob: TestUser;
  /** Never written to: for assertions about a brand-new workspace. */
  let fresh: TestUser;

  beforeAll(async () => {
    alice = await createTestUser('acc-alice');
    bob = await createTestUser('acc-bob');
    fresh = await createTestUser('acc-fresh');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob, fresh);
  });

  describe('createAccount', () => {
    it('creates a bank with aliases and an estimated starting balance against Opening balances', async () => {
      const result = await asUser(
        alice,
        async (ctx) => {
          const created = await createAccount(ctx, {
            kind: 'bank',
            name: 'Sample savings',
            currency: 'LKR',
            bankCode: 'combank',
            numberMasked: '8000000001',
            aliases: [
              { kind: 'account_number', value: '8000 0000 01' },
              { kind: 'card_last4', value: '#1234' },
            ],
            startingBalanceMinor: 1_200_000,
          });
          const aliases = await ctx.tx<{ kind: string; value: string }[]>`
            select kind, value from nett.account_aliases where account_id = ${created.id} order by kind`;
          const txn = await ctx.tx<{ kind: string; state: string; source: string; purchase_date: string }[]>`
            select t.kind, t.state, t.source, t.purchase_date::text from nett.transactions t
            join nett.ledger_lines l on l.transaction_id = t.id where l.account_id = ${created.id}`;
          const opening = await placeByRole(ctx, 'opening_balances');
          const lines = await ctx.tx<{ account_id: string; amount: string; clear_state: string | null }[]>`
            select l.account_id, l.amount_minor::text as amount, l.clear_state from nett.ledger_lines l
            where l.transaction_id = (select transaction_id from nett.ledger_lines where account_id = ${created.id})
            order by l.position`;
          return { created, aliases: [...aliases], txn: [...txn], lines: [...lines], opening };
        },
        at,
      );
      expect(result.created).toMatchObject({
        kind: 'bank',
        name: 'Sample savings',
        currency: 'LKR',
        bankCode: 'combank',
        numberMasked: '•••• 0001',
        isSpendable: true,
        archived: false,
        balances: [{ currency: 'LKR', minor: 1_200_000 }],
        verification: {
          verifiedAsOf: null,
          verifiedBalance: null,
          pendingCount: 1,
          estimatedSince: '2026-12-02',
          balanceKnown: true, // a typed starting balance anchors it
        },
      });
      expect(result.aliases).toStrictEqual([
        { kind: 'account_number', value: '8000000001' },
        { kind: 'card_last4', value: '1234' },
      ]);
      expect(result.txn).toStrictEqual([
        { kind: 'opening_balance', state: 'estimated', source: 'manual', purchase_date: '2026-12-02' },
      ]);
      expect(result.lines).toStrictEqual([
        { account_id: result.created.id, amount: '1200000', clear_state: 'pending' },
        { account_id: result.opening, amount: '-1200000', clear_state: null },
      ]);
    });

    it('marks agent-made starting balances as agent and supports negative card balances', async () => {
      const card = await asUser(
        alice,
        async (ctx) => {
          const created = await createAccount(ctx, {
            kind: 'credit_card',
            name: 'Sample card',
            currency: 'LKR',
            startingBalanceMinor: -250_000,
          });
          const src = await ctx.tx<{ source: string }[]>`
            select t.source from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id
            where l.account_id = ${created.id}`;
          return { created, src: [...src] };
        },
        { now: NOW, actor: { type: 'agent_token', scope: 'read_write' } },
      );
      expect(card.created.balances).toStrictEqual([{ currency: 'LKR', minor: -250_000 }]);
      expect(card.created.isSpendable).toBe(false);
      expect(card.src).toStrictEqual([{ source: 'agent' }]);
    });

    it('creates people, income sources, categories and investment places', async () => {
      const made = await asUser(alice, async (ctx) => ({
        person: await createAccount(ctx, {
          kind: 'person',
          name: 'Sample Friend',
          aliases: [{ kind: 'payee_pattern', value: 's friend' }],
        }),
        income: await createAccount(ctx, { kind: 'income', name: 'Sample Employer salary' }),
        expense: await createAccount(ctx, { kind: 'expense', name: 'Pets', icon: 'paw' }),
        investment: await createAccount(ctx, { kind: 'investment', name: 'Sample MMF', currency: 'LKR' }),
      }));
      expect(made.person).toMatchObject({
        kind: 'person',
        currency: null,
        isSpendable: false,
        balances: [],
        verification: null,
      });
      expect(made.income).toMatchObject({ kind: 'income', balances: [] });
      expect(made.expense).toMatchObject({ kind: 'expense', icon: 'paw' });
      expect(made.investment).toMatchObject({
        kind: 'investment',
        isSpendable: false,
        balances: [{ currency: 'LKR', minor: 0 }],
      });
    });

    it.each([
      [{ kind: 'bank', name: 'No currency' }, 'invalid_input'],
      [{ kind: 'cash', name: 'Cash 2', currency: 'LKR', bankCode: 'combank' }, 'invalid_input'],
      [{ kind: 'person', name: 'Spendable friend', isSpendable: true }, 'invalid_input'],
      [{ kind: 'expense', name: 'Opening x', startingBalanceMinor: 100 }, 'invalid_input'],
      [{ kind: 'equity', name: 'Mine' }, 'invalid_input'],
      [
        { kind: 'bank', name: 'Bad alias', currency: 'LKR', aliases: [{ kind: 'card_last4', value: '12' }] },
        'invalid_input',
      ],
      [
        { kind: 'person', name: 'Card person', aliases: [{ kind: 'card_last4', value: '9999' }] },
        'invalid_input',
      ],
      [{ kind: 'bank', name: 'Float', currency: 'LKR', startingBalanceMinor: 10.5 }, 'invalid_input'],
    ])('rejects %j', async (input, code) => {
      await expect(asUser(alice, async (ctx) => createAccount(ctx, unchecked(input)))).rejects.toMatchObject({
        code,
      });
    });

    it('refuses a second active place of the same kind and name, any case', async () => {
      await asUser(alice, async (ctx) => createAccount(ctx, { kind: 'person', name: 'Twin Name' }));
      await expect(
        asUser(alice, async (ctx) => createAccount(ctx, { kind: 'person', name: 'twin name' })),
      ).rejects.toMatchObject({ code: 'conflict' });
      // A category may share a person's name.
      await expect(
        asUser(alice, async (ctx) => createAccount(ctx, { kind: 'expense', name: 'Twin Name' })),
      ).resolves.toMatchObject({ kind: 'expense' });
    });

    it('rolls back the whole place when an alias conflicts', async () => {
      await asUser(alice, async (ctx) =>
        createAccount(ctx, {
          kind: 'bank',
          name: 'Alias owner',
          currency: 'LKR',
          aliases: [{ kind: 'card_last4', value: '4321' }],
        }),
      );
      await expect(
        asUser(alice, async (ctx) =>
          createAccount(ctx, {
            kind: 'bank',
            name: 'Alias thief',
            currency: 'LKR',
            aliases: [{ kind: 'card_last4', value: '4321' }],
          }),
        ),
      ).rejects.toMatchObject({
        code: 'conflict',
        message: 'The card ending 4321 already belongs to Alias owner',
      });
      const places = await asUser(alice, async (ctx) => listAccounts(ctx));
      expect(places.map((a) => a.name)).not.toContain('Alias thief');
    });
  });

  describe('listAccounts / getBalances', () => {
    it('lists active places of every kind, filters by kind, hides archived unless asked', async () => {
      const r = await asUser(alice, async (ctx) => {
        const old = await insertPlace(ctx, { kind: 'expense', name: 'Old hobby', currency: null });
        await archiveAccount(ctx, old);
        return {
          all: await listAccounts(ctx),
          withArchived: await listAccounts(ctx, { includeArchived: true }),
          expenses: await listAccounts(ctx, { kinds: ['expense'] }),
          balances: await getBalances(ctx),
        };
      });
      expect(r.all.map((a) => a.name)).not.toContain('Old hobby');
      expect(r.withArchived.map((a) => a.name)).toContain('Old hobby');
      expect([...new Set(r.expenses.map((a) => a.kind))]).toStrictEqual(['expense']);
      expect(r.expenses.map((a) => a.name)).toContain('Groceries');
      const moneyKinds = new Set(['bank', 'credit_card', 'cash', 'wallet', 'investment']);
      expect(r.balances.filter((a) => !moneyKinds.has(a.kind))).toStrictEqual([]);
    });

    it('shows a new workspace’s cash wallet with a zero balance in its currency', async () => {
      const balances = await asUser(fresh, async (ctx) => getBalances(ctx));
      expect(byName(balances, 'Cash')).toMatchObject({
        systemRole: 'cash_wallet',
        balances: [{ currency: 'LKR', minor: 0 }],
        verification: null,
      });
    });

    it('rejects an unknown kind', async () => {
      await expect(
        asUser(alice, async (ctx) => listAccounts(ctx, { kinds: unchecked(['vault']) })),
      ).rejects.toMatchObject({
        code: 'invalid_input',
      });
    });

    it('shows the verification chip after a checkpoint', async () => {
      const r = await asUser(alice, async (ctx) => {
        const bank = await insertPlace(ctx, { kind: 'bank', name: 'Chip bank' });
        const groceries = await placeByName(ctx, 'Groceries');
        const opening = await placeByRole(ctx, 'opening_balances');
        await postTxn(ctx, {
          kind: 'opening_balance',
          date: '2026-10-31',
          lines: [
            [bank, 10_000_000],
            [opening, -10_000_000],
          ],
        });
        await spend(ctx, { from: bank, category: groceries, amount: 100_000, date: '2026-11-10' });
        await spend(ctx, { from: bank, category: groceries, amount: 50_000, date: '2026-11-29' }); // posts after the period end
        const verified = await reconcileUpTo(ctx, bank, '2026-11-20');
        await spend(ctx, { from: bank, category: groceries, amount: 20_000, date: '2026-12-01' });
        await spend(ctx, {
          from: bank,
          category: groceries,
          amount: 30_000,
          date: '2026-11-25',
          state: 'void',
        });
        return { verified, chip: byName(await getBalances(ctx), 'Chip bank') };
      });
      expect(r.verified).toBe(9_900_000);
      expect(r.chip.balances).toStrictEqual([{ currency: 'LKR', minor: 9_830_000 }]);
      expect(r.chip.verification).toStrictEqual({
        verifiedAsOf: '2026-11-20',
        verifiedBalance: { currency: 'LKR', minor: 9_900_000 },
        pendingCount: 2,
        estimatedSince: '2026-11-29',
        balanceKnown: true,
      });
    });

    it('falls back to the earliest pending date when every estimate predates the checkpoint', async () => {
      const chip = await asUser(alice, async (ctx) => {
        const bank = await insertPlace(ctx, { kind: 'bank', name: 'Late bank' });
        const groceries = await placeByName(ctx, 'Groceries');
        await spend(ctx, { from: bank, category: groceries, amount: 100_000, date: '2026-11-10' });
        await reconcileUpTo(ctx, bank, '2026-11-15');
        // An estimate dated before the checkpoint that the statement did not contain yet.
        await spend(ctx, {
          from: bank,
          category: groceries,
          amount: 7000,
          date: '2026-11-14',
          merchant: 'SAMPLE LATE POSTER',
        });
        return byName(await getBalances(ctx), 'Late bank').verification;
      });
      expect(chip).toStrictEqual({
        verifiedAsOf: '2026-11-15',
        verifiedBalance: { currency: 'LKR', minor: -100_000 },
        pendingCount: 1,
        estimatedSince: '2026-11-14',
        balanceKnown: true,
      });
    });
  });

  describe('updateAccount', () => {
    it('renames, changes icon and spendable flag, masks numbers', async () => {
      const updated = await asUser(alice, async (ctx) => {
        const bank = await insertPlace(ctx, { kind: 'bank', name: 'Rename me' });
        return updateAccount(ctx, bank, {
          name: 'Renamed bank',
          icon: 'bank',
          isSpendable: false,
          numberMasked: '1234567890',
        });
      });
      expect(updated).toMatchObject({
        name: 'Renamed bank',
        icon: 'bank',
        isSpendable: false,
        numberMasked: '•••• 7890',
      });
    });

    it('refuses a spendable category and a clashing name', async () => {
      await expect(
        asUser(alice, async (ctx) =>
          updateAccount(ctx, await placeByName(ctx, 'Groceries'), { isSpendable: true }),
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        asUser(alice, async (ctx) =>
          updateAccount(ctx, await placeByName(ctx, 'Groceries'), { name: 'eating OUT' }),
        ),
      ).rejects.toMatchObject({ code: 'conflict' });
    });

    it('refuses unknown fields', async () => {
      await expect(
        asUser(alice, async (ctx) =>
          updateAccount(ctx, await placeByName(ctx, 'Groceries'), unchecked({ kind: 'bank' })),
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });
  });

  describe('archiveAccount', () => {
    it('refuses a money place that still holds money, with the amount', async () => {
      await expect(
        asUser(alice, async (ctx) => {
          const bank = await insertPlace(ctx, { kind: 'bank', name: 'Full bank' });
          const opening = await placeByRole(ctx, 'opening_balances');
          await postTxn(ctx, {
            kind: 'opening_balance',
            date: '2026-11-01',
            lines: [
              [bank, 123_456],
              [opening, -123_456],
            ],
          });
          await archiveAccount(ctx, bank);
        }),
      ).rejects.toMatchObject({
        code: 'invalid_input',
        message:
          'Full bank still has a balance of Rs 1,234.56. Move the money out or record the real balance first.',
      });
    });

    it('refuses a person who still owes money', async () => {
      await expect(
        asUser(alice, async (ctx) => {
          const person = await insertPlace(ctx, { kind: 'person', name: 'Owing friend', currency: null });
          const cash = await placeByRole(ctx, 'cash_wallet');
          await postTxn(ctx, {
            kind: 'other',
            date: '2026-11-01',
            lines: [
              [cash, -5000],
              [person, 5000],
            ],
          });
          await archiveAccount(ctx, person);
        }),
      ).rejects.toThrow('Owing friend still has a balance of Rs 50.00. Settle up first.');
    });

    it('refuses system places', async () => {
      await expect(
        asUser(alice, async (ctx) => archiveAccount(ctx, await placeByRole(ctx, 'uncategorised'))),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });

    it('archives an emptied place once; archiving again is a no-op', async () => {
      const r = await asUser(
        alice,
        async (ctx) => {
          const bank = await insertPlace(ctx, { kind: 'bank', name: 'Emptied bank' });
          const opening = await placeByRole(ctx, 'opening_balances');
          await postTxn(ctx, {
            kind: 'opening_balance',
            date: '2026-11-01',
            lines: [
              [bank, 5000],
              [opening, -5000],
            ],
          });
          await postTxn(ctx, {
            kind: 'opening_balance',
            date: '2026-11-02',
            lines: [
              [bank, -5000],
              [opening, 5000],
            ],
          });
          await archiveAccount(ctx, bank);
          const first = await ctx.tx<
            { archived_at: Date }[]
          >`select archived_at from nett.accounts where id = ${bank}`;
          await archiveAccount(ctx, bank);
          const second = await ctx.tx<
            { archived_at: Date }[]
          >`select archived_at from nett.accounts where id = ${bank}`;
          return { first: first[0]?.archived_at, second: second[0]?.archived_at };
        },
        at,
      );
      expect(r.first).toStrictEqual(NOW);
      expect(r.second).toStrictEqual(NOW);
    });
  });

  describe('addAlias', () => {
    it('normalises, is idempotent on the same place and conflicts across places', async () => {
      const r = await asUser(alice, async (ctx) => {
        const a = await insertPlace(ctx, { kind: 'bank', name: 'Alias A' });
        const b = await insertPlace(ctx, { kind: 'bank', name: 'Alias B' });
        await addAlias(ctx, a, { kind: 'account_suffix', value: 'AC **7001' });
        await addAlias(ctx, a, { kind: 'account_suffix', value: '7001' });
        const rows = await ctx.tx<
          { value: string }[]
        >`select value from nett.account_aliases where account_id = ${a}`;
        return { a, b, rows: [...rows] };
      });
      expect(r.rows).toStrictEqual([{ value: '7001' }]);
      await expect(
        asUser(alice, async (ctx) => addAlias(ctx, r.b, { kind: 'account_suffix', value: '**7001' })),
      ).rejects.toMatchObject({
        code: 'conflict',
        message: 'The account ending 7001 already belongs to Alias A',
      });
    });

    it('rejects aliases that do not fit the place, and malformed ids', async () => {
      await expect(
        asUser(alice, async (ctx) =>
          addAlias(ctx, await placeByName(ctx, 'Groceries'), { kind: 'payee_pattern', value: 'SAMPLE' }),
        ),
      ).rejects.toMatchObject({ code: 'invalid_input' });
      await expect(
        asUser(alice, async (ctx) => addAlias(ctx, 'not-an-id', { kind: 'card_last4', value: '1111' })),
      ).rejects.toMatchObject({ code: 'invalid_input' });
    });
  });

  describe('getPeopleBalances', () => {
    it('reports who owes whom per currency, ignoring void transactions', async () => {
      const r = await asUser(alice, async (ctx) => {
        const bank = await insertPlace(ctx, { kind: 'bank', name: 'Shared bills bank' });
        const usdCard = await insertPlace(ctx, { kind: 'credit_card', name: 'USD card', currency: 'USD' });
        const phone = await placeByName(ctx, 'Phone & internet');
        const ama = await insertPlace(ctx, { kind: 'person', name: 'Ama Sample', currency: null });
        const kamal = await insertPlace(ctx, { kind: 'person', name: 'Kamal Sample', currency: null });
        const nimal = await insertPlace(ctx, { kind: 'person', name: 'Nimal Sample', currency: null });
        await postTxn(ctx, {
          kind: 'shared_bill',
          date: '2026-11-05',
          lines: [
            [bank, -400_000],
            [phone, 100_000],
            [ama, 100_000],
            [kamal, 100_000],
            [nimal, 100_000],
          ],
        });
        await postTxn(ctx, {
          kind: 'settlement',
          date: '2026-11-08',
          lines: [
            [bank, 100_000],
            [kamal, -100_000],
          ],
        });
        await postTxn(ctx, {
          kind: 'other',
          date: '2026-11-09',
          currency: 'USD',
          lines: [
            [usdCard, -2500],
            [ama, 2500],
          ],
        });
        await postTxn(ctx, {
          kind: 'other',
          date: '2026-11-20',
          state: 'void',
          lines: [
            [bank, -9900],
            [nimal, 9900],
          ],
        });
        await postTxn(ctx, {
          kind: 'other',
          date: '2026-11-10',
          lines: [
            [bank, 30_000],
            [nimal, -130_000],
            [phone, 100_000],
          ],
        });
        return { people: await getPeopleBalances(ctx), ama, kamal, nimal };
      });
      const people = r.people.filter((p) => p.name.endsWith(' Sample'));
      expect(people).toStrictEqual([
        {
          personId: r.ama,
          name: 'Ama Sample',
          balances: [
            { currency: 'LKR', minor: 100_000 },
            { currency: 'USD', minor: 2500 },
          ],
          lastActivity: '2026-11-09',
        },
        { personId: r.kamal, name: 'Kamal Sample', balances: [], lastActivity: '2026-11-08' },
        {
          personId: r.nimal,
          name: 'Nimal Sample',
          balances: [{ currency: 'LKR', minor: -30_000 }],
          lastActivity: '2026-11-10',
        },
      ]);
    });
  });

  describe('isolation', () => {
    it('another user cannot see, change, archive or alias my places', async () => {
      const mine = await asUser(alice, async (ctx) =>
        insertPlace(ctx, { kind: 'bank', name: 'Private bank' }),
      );
      const bobView = await asUser(bob, async (ctx) => listAccounts(ctx, { includeArchived: true }));
      expect(bobView.map((a) => a.id)).not.toContain(mine);
      await expect(
        asUser(bob, async (ctx) => updateAccount(ctx, mine, { name: 'Hijacked' })),
      ).rejects.toMatchObject({
        code: 'not_found',
      });
      await expect(asUser(bob, async (ctx) => archiveAccount(ctx, mine))).rejects.toMatchObject({
        code: 'not_found',
      });
      await expect(
        asUser(bob, async (ctx) => addAlias(ctx, mine, { kind: 'card_last4', value: '5555' })),
      ).rejects.toMatchObject({ code: 'not_found' });
      const still = await asUser(alice, async (ctx) => byName(await listAccounts(ctx), 'Private bank').name);
      expect(still).toBe('Private bank');
    });

    it('aliases are per owner: two users may use the same card digits', async () => {
      await asUser(alice, async (ctx) =>
        createAccount(ctx, {
          kind: 'bank',
          name: 'Alice card bank',
          currency: 'LKR',
          aliases: [{ kind: 'card_last4', value: '2468' }],
        }),
      );
      await expect(
        asUser(bob, async (ctx) =>
          createAccount(ctx, {
            kind: 'bank',
            name: 'Bob card bank',
            currency: 'LKR',
            aliases: [{ kind: 'card_last4', value: '2468' }],
          }),
        ),
      ).resolves.toMatchObject({ name: 'Bob card bank' });
    });
  });
});
