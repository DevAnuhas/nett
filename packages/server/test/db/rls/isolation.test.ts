/**
 * Row level security isolation (ARCHITECTURE.md §1.5, §7.1; journey J8 at the database level).
 *
 * Table and view lists come from the catalog, so a new table is attacked automatically: the suite
 * fails when a table lacks RLS / FORCE RLS or an owner_id, is missing from the fixture, or lets
 * user B select, insert, update or delete user A's rows through withUser.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { seedEverything, seedSystemWritten } from './fixture.ts';
import {
  anonPrivileges,
  anonQueryOutcome,
  catalog,
  crossOwnerReference,
  definerFunctions,
  fixtureGaps,
  foreignInsertsAllowed,
  foreignRowsVisible,
  foreignRowsWritable,
  handOverAllowed,
  nonInvokerViews,
  ownRowsInvisible,
  rlsFlagViolations,
  rowCounts,
  serverOnlyFunctionOutcomes,
} from './probes.ts';

describe('rls isolation between two users', () => {
  let alice: TestUser;
  let bob: TestUser;
  let tables: string[];
  let views: string[];

  beforeAll(async () => {
    alice = await createTestUser('rls-alice');
    bob = await createTestUser('rls-bob');
    await asUser(alice, async (ctx) => seedEverything(ctx));
    await asUser(bob, async (ctx) => seedEverything(ctx));
    await Promise.all([seedSystemWritten(alice.userId), seedSystemWritten(bob.userId)]);
    tables = await catalog('BASE TABLE');
    views = await catalog('VIEW');
  });

  afterAll(async () => {
    await deleteTestUsers(alice, bob);
  });

  it('finds the schema populated', () => {
    expect(tables.length).toBeGreaterThanOrEqual(32);
    expect(views).toStrictEqual(expect.arrayContaining(['account_balances', 'latest_checkpoints']));
  });

  it('enables and forces RLS on every table, each with owner_id and owner policies', async () => {
    await expect(rlsFlagViolations()).resolves.toStrictEqual([]);
  });

  it('has fixture rows for both users in every table (extend fixture.ts when adding a table)', async () => {
    await expect(fixtureGaps([alice, bob], tables)).resolves.toStrictEqual([]);
  });

  it("never shows B a row that is not B's, in any table or view", async () => {
    await expect(foreignRowsVisible(bob, [...tables, ...views])).resolves.toStrictEqual([]);
  });

  it("lets B see B's own rows in every table (the probes are not vacuous)", async () => {
    await expect(ownRowsInvisible(bob, tables)).resolves.toStrictEqual([]);
  });

  it("refuses B inserting rows owned by A: minimal rows and copies of A's real rows", async () => {
    const before = await rowCounts(alice, tables);
    await expect(foreignInsertsAllowed(bob, alice, tables)).resolves.toStrictEqual([]);
    await expect(rowCounts(alice, tables)).resolves.toStrictEqual(before);
  });

  it("updates and deletes none of A's rows", async () => {
    const before = await rowCounts(alice, tables);
    await expect(foreignRowsWritable(bob, alice, tables)).resolves.toStrictEqual([]);
    await expect(rowCounts(alice, tables)).resolves.toStrictEqual(before);
  });

  it('refuses B handing its own rows over to A', async () => {
    const before = await rowCounts(alice, tables);
    await expect(handOverAllowed(bob, alice, tables)).resolves.toStrictEqual([]);
    await expect(rowCounts(alice, tables)).resolves.toStrictEqual(before);
  });

  it("cannot point B's rows at A's rows (composite foreign keys)", async () => {
    await expect(crossOwnerReference(bob, alice)).resolves.toBe('23503');
  });
});

describe('schema reachability and privileged functions', () => {
  it('keeps the `nett` schema unreachable for anon', async () => {
    const tables = await catalog('BASE TABLE');
    await expect(anonPrivileges(tables)).resolves.toStrictEqual([]);
    await expect(anonQueryOutcome()).resolves.toBe('42501');
  });

  it('lets no security-definer function run for anon, and for authenticated only allow-listed ones', async () => {
    const report = await definerFunctions();
    expect(report.names).toStrictEqual(
      expect.arrayContaining([
        'bootstrap_owner',
        'resolve_agent_token',
        'resolve_device_token',
        'resolve_oauth_grant',
      ]),
    );
    expect(report.violations).toStrictEqual([]);
  });

  it('keeps every `nett` view security_invoker, so the caller RLS applies', async () => {
    await expect(nonInvokerViews()).resolves.toStrictEqual([]);
  });

  it('refuses token resolution and bootstrap to the authenticated role', async () => {
    const user = await createTestUser('rls-fn');
    try {
      await expect(serverOnlyFunctionOutcomes(user)).resolves.toStrictEqual([
        '42501',
        '42501',
        '42501',
        '42501',
      ]);
    } finally {
      await deleteTestUsers(user);
    }
  });
});
