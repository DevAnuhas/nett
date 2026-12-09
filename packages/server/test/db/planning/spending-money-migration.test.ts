/**
 * The one-time switch-off in migration 20261209070000 (D-129), run against existing rows. CI applies
 * migrations to an empty database, so the migration's own run touches nothing: this applies the
 * same function, scoped to synthetic users of this file, to accounts set up the way they were before
 * it (a savings destination still counting as spending money), and checks the record it leaves and
 * the reverse query D-129 gives.
 */
// The guard's text is read from the migration itself, so the test runs exactly what deploys.
// oxlint-disable-next-line import/no-nodejs-modules -- tests run in Node
import { readFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import type { Ctx } from '../../../src/db.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

interface Before {
  user: TestUser;
  destination: string;
  chosen: string;
  everyday: string;
}

async function bank(ctx: Ctx, name: string): Promise<string> {
  const created = await createAccount(ctx, { kind: 'bank', name, currency: 'LKR' });
  return created.id;
}

/** Accounts as they stood before the migration: the plan saves into an account that still counts. */
async function before(users: TestUser[], label: string, mode: 'fixed' | 'none' = 'fixed'): Promise<Before> {
  const user = await createTestUser(label);
  users.push(user);
  const ids = await asUser(user, async (ctx) => ({
    destination: await bank(ctx, 'Sample savings'),
    chosen: await bank(ctx, 'Sample joint'),
    everyday: await bank(ctx, 'Sample current'),
  }));
  await testSql()`update nett.accounts set spendable_chosen = true where id = ${ids.chosen}`;
  await testSql()`
    update nett.plan_settings set savings_mode = ${mode}, savings_value = 100000,
      savings_from_account_id = ${ids.everyday}, savings_to_account_id = ${ids.destination}
    where owner_id = ${user.userId}`;
  return { user, ...ids };
}

/** Whether each of the person's bank accounts counts as spending money, by name. */
async function spendable(user: TestUser): Promise<Record<string, boolean>> {
  const rows = await testSql()<{ name: string; is_spendable: boolean }[]>`
    select name, is_spendable from nett.accounts where owner_id = ${user.userId} and kind = 'bank'`;
  return Object.fromEntries(rows.map((r) => [r.name, r.is_spendable]));
}

async function savingsCounts(user: TestUser): Promise<boolean | undefined> {
  const all = await spendable(user);
  return all['Sample savings'];
}

/** The migration's function, for one person: how many accounts it switched off. */
async function switchOff(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select nett.stop_counting_savings_destinations(${user.userId}) as n`;
  return row?.n ?? -1;
}

const MIGRATION = new URL(
  '../../../../../supabase/migrations/20261209070000_spending_money_choice.sql',
  import.meta.url,
);

/** The migration's guard: the DO block that refuses a role that does not bypass RLS. */
async function guardBlock(): Promise<string> {
  const text = await readFile(MIGRATION, 'utf8');
  const block = /do \$\$\s*begin\s*if not \(select rolsuper or rolbypassrls[\s\S]*?end \$\$;/u.exec(
    text,
  )?.[0];
  if (block === undefined) throw new Error('the migration has no RLS guard');
  return block;
}

describe('migration: savings destinations stop counting as spending money', () => {
  const users: TestUser[] = [];
  afterAll(async () => deleteTestUsers(...users));

  it('switches off the account savings move into, and records it in that person’s activity', async () => {
    const was = await before(users, 'mig-destination');
    await expect(switchOff(was.user)).resolves.toBe(1);
    await expect(spendable(was.user)).resolves.toStrictEqual({
      'Sample savings': false,
      'Sample joint': true,
      'Sample current': true,
    });
    const log = await testSql()<{ actor_type: string; action: string; target_id: string; outcome: string }[]>`
      select actor_type, action, target_id, outcome from nett.audit_log
      where owner_id = ${was.user.userId} and action = 'system.spending_money_off'`;
    expect([...log]).toStrictEqual([
      {
        actor_type: 'system',
        action: 'system.spending_money_off',
        target_id: was.destination,
        outcome: 'ok',
      },
    ]);
  });

  it('leaves a destination the person set themselves, and an account when savings are off', async () => {
    const chosen = await before(users, 'mig-chosen');
    await testSql()`update nett.accounts set spendable_chosen = true where id = ${chosen.destination}`;
    const off = await before(users, 'mig-savings-off', 'none');
    await expect(switchOff(chosen.user)).resolves.toBe(0);
    await expect(switchOff(off.user)).resolves.toBe(0);
    await expect(savingsCounts(chosen.user)).resolves.toBe(true);
    await expect(savingsCounts(off.user)).resolves.toBe(true);
  });

  it('touches only the person it is run for, and running it again changes nothing', async () => {
    const mine = await before(users, 'mig-mine');
    const theirs = await before(users, 'mig-theirs');
    await expect(switchOff(mine.user)).resolves.toBe(1);
    await expect(switchOff(mine.user)).resolves.toBe(0);
    await expect(savingsCounts(theirs.user)).resolves.toBe(true);
  });

  it('runs only as the admin role: never by the app, a signed-in person or the API roles', async () => {
    // With no owner it rewrites everyone's accounts, so no runtime path may call it.
    const can = await testSql()<{ role: string; allowed: boolean }[]>`
      select r.role, has_function_privilege(r.role, 'nett.stop_counting_savings_destinations(uuid)', 'execute') as allowed
      from unnest(array['postgres', 'nett_app', 'authenticated', 'anon', 'service_role']) as r(role)`;
    expect(Object.fromEntries(can.map((r) => [r.role, r.allowed]))).toStrictEqual({
      postgres: true,
      nett_app: false,
      authenticated: false,
      anon: false,
      service_role: false,
    });
    const user = await createTestUser('mig-runtime');
    users.push(user);
    await expect(
      asUser(user, async (ctx) => ctx.tx`select nett.stop_counting_savings_destinations(null)`),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('refuses to run the switch-off under a role that keeps RLS, where it would match nothing', async () => {
    const guard = await guardBlock();
    // The admin role bypasses RLS: the guard lets the migration go on.
    await expect(testSql().unsafe(guard)).resolves.toBeDefined();
    // A signed-in role does not: the guard stops the migration with its reason.
    await expect(
      testSql().begin(async (tx) => {
        await tx.unsafe('set local role authenticated');
        await tx.unsafe(guard);
      }),
    ).rejects.toThrow('stop_counting_savings_destinations needs a role that bypasses RLS');
  });

  it('can be reversed from its record (the query in D-129)', async () => {
    const was = await before(users, 'mig-reverse');
    await switchOff(was.user);
    await testSql()`
      update nett.accounts a set is_spendable = true
      from nett.audit_log l
      where l.action = 'system.spending_money_off' and l.actor_type = 'system'
        and l.detail->>'reason' = 'savings_destination' and l.target_type = 'account'
        and l.owner_id = a.owner_id and l.target_id = a.id::text and not a.spendable_chosen
        and a.owner_id = ${was.user.userId}`;
    await expect(savingsCounts(was.user)).resolves.toBe(true);
  });
});
