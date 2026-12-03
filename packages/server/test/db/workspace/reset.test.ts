/**
 * Start over (workspace.resetWorkspace): wipes the owner's ledger in one transaction, keeps who
 * they are and how they reach nett, and works the same the second time. Each test owns its users.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createAgentToken, createDevice } from '../../../src/access.ts';
import { NettError } from '../../../src/errors.ts';
import { resolveAgentToken, resolveDeviceToken } from '../../../src/system.ts';
import { resetWorkspace, workspaceCounts, WORKSPACE_TABLES } from '../../../src/workspace.ts';
import { asUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { replay, scenarioLedger } from '../engine/scenario-kit.ts';

const NOW = new Date('2026-12-04T10:00:00+05:30');

/** Rows per owner table (the dry run's numbers). */
async function counts(user: TestUser): Promise<Record<string, number>> {
  const result = await asUser(user, async (ctx) => workspaceCounts(ctx));
  return Object.fromEntries([...result.wiped, ...result.kept].map((t) => [t.table, t.rows]));
}

/** Every nett table with an owner_id, from the catalog. */
async function ownerTables(): Promise<string[]> {
  const rows = await testSql()<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p')
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    order by c.relname`;
  return rows.map((r) => r.relname);
}

async function keptInDatabase(): Promise<string[]> {
  const [row] = await testSql()<{ kept: string[] }[]>`select nett.workspace_kept_tables() as kept`;
  return [...(row?.kept ?? [])].toSorted();
}

/** Account names and system roles, as a new user gets them (ids aside). */
async function places(user: TestUser): Promise<string[]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ name: string; role: string | null }[]>`
      select name, system_role as role from nett.accounts order by name`;
    return rows.map((r) => `${r.name}|${r.role ?? ''}`);
  });
}

/** Owner tables a reset keeps, and the ones it wipes. */
const KEPT = Object.keys(WORKSPACE_TABLES).filter((t) => WORKSPACE_TABLES[t]?.reset === 'kept');
const WIPED = Object.keys(WORKSPACE_TABLES).filter((t) => WORKSPACE_TABLES[t]?.reset !== 'kept');
/** What a new user starts with: 13 system places and 15 categories, and default plan settings. */
const NEW_USER: Record<string, number> = { accounts: 28, plan_settings: 1 };
const AFTER_RESET = Object.fromEntries(WIPED.map((t) => [t, NEW_USER[t] ?? 0]));
const LEDGER = ['transactions', 'ledger_lines', 'originals', 'statement_rows', 'questions'];

function pick(rows: Record<string, number>, tables: readonly string[]): Record<string, number | undefined> {
  return Object.fromEntries(tables.map((t) => [t, rows[t]]));
}

function withoutLog(rows: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(rows).filter(([table]) => table !== 'audit_log'));
}

function grew(after: Record<string, number>, before: Record<string, number>, table: string): number {
  return (after[table] ?? 0) - (before[table] ?? 0);
}

async function ownerOfDevice(token: string): Promise<string | undefined> {
  const found = await resolveDeviceToken(testSql(), token);
  return found?.userId;
}

async function ownerOfAgent(token: string): Promise<string | undefined> {
  const found = await resolveAgentToken(testSql(), token);
  return found?.userId;
}

/** Resets the user's workspace from this day: 'ok', or the error code it was refused with. */
async function resetOutcome(user: TestUser, trackFrom: string): Promise<string> {
  try {
    await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom }), { now: NOW });
    return 'ok';
  } catch (error) {
    return error instanceof NettError ? error.code : String(error);
  }
}

describe('workspace reset', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  /** A user with a real month on the ledger, a phone and an agent token. */
  async function busyOwner(label: string): Promise<{ user: TestUser; device: string; agent: string }> {
    const ledger = await scenarioLedger(label);
    users.push(ledger.user);
    await replay(ledger, 'two-bank-nov-2026');
    const device = await asUser(ledger.user, async (ctx) => createDevice(ctx, 'Phone'));
    const agent = await asUser(ledger.user, async (ctx) =>
      createAgentToken(ctx, { name: 'Agent', scope: 'read_write' }),
    );
    await testSql()`update nett.profiles set display_name = 'Sample Owner', digest_hour = 21 where owner_id = ${ledger.user.userId}`;
    return { user: ledger.user, device: device.token, agent: agent.token };
  }

  it('classifies every owner table: what the database keeps, and everything else wiped', async () => {
    const classified = Object.entries(WORKSPACE_TABLES);
    expect({
      tables: classified.map(([table]) => table).toSorted(),
      kept: classified
        .filter(([, t]) => t.reset === 'kept')
        .map(([table]) => table)
        .toSorted(),
    }).toStrictEqual({ tables: await ownerTables(), kept: await keptInDatabase() });
  });

  it('wipes the ledger, keeps the owner, their phones, tokens and settings, and logs it', async () => {
    const { user, device, agent } = await busyOwner('reset-busy');
    const before = await counts(user);
    const result = await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), {
      now: NOW,
    });
    const after = await counts(user);
    const [profile] = await testSql()<
      { track_from: string; onboarding: unknown; display_name: string; digest_hour: number }[]
    >`
      select track_from::text, onboarding, display_name, digest_hour from nett.profiles where owner_id = ${user.userId}`;
    const [audit] = await testSql()<{ outcome: string; detail: Record<string, unknown> }[]>`
      select outcome, detail from nett.audit_log where owner_id = ${user.userId} and action = 'workspace.reset'`;
    const keptButLog = KEPT.filter((t) => t !== 'audit_log');
    expect({
      ledgerBefore: LEDGER.map((t) => grew(before, {}, t) > 0),
      wipedAfter: pick(after, WIPED),
      keptAfter: pick(after, keptButLog),
      auditGrew: grew(after, before, 'audit_log'),
      profile,
      audit: [audit?.outcome, typeof audit?.detail.deleted],
      deletedTransactions: result.deleted.transactions,
      phone: await ownerOfDevice(device),
      agent: await ownerOfAgent(agent),
    }).toStrictEqual({
      ledgerBefore: LEDGER.map(() => true),
      // A new user's system places and categories, and default plan settings, come back.
      wipedAfter: AFTER_RESET,
      keptAfter: pick(before, keptButLog),
      auditGrew: 1,
      profile: { track_from: '2026-11-01', onboarding: {}, display_name: 'Sample Owner', digest_hour: 21 },
      audit: ['ok', 'object'],
      deletedTransactions: before.transactions,
      phone: user.userId,
      agent: user.userId,
    });
  });

  it('leaves the same workspace when run twice, as a new user has it', async () => {
    const { user } = await busyOwner('reset-twice');
    await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), { now: NOW });
    const once = { rows: withoutLog(await counts(user)), places: await places(user) };
    await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), { now: NOW });
    const twice = { rows: withoutLog(await counts(user)), places: await places(user) };
    // The activity log grows by one entry per run; everything else is as the first run left it.
    expect(twice).toStrictEqual(once);
  });

  it('refuses the demo workspace and changes nothing', async () => {
    const { user } = await busyOwner('reset-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    const before = await counts(user);
    const attempt = await resetOutcome(user, '2026-11-01');
    expect([attempt, await counts(user)]).toStrictEqual(['permission_denied', before]);
  });

  it('touches only the signed-in owner', async () => {
    const a = await busyOwner('reset-a');
    const b = await busyOwner('reset-b');
    const before = await counts(b.user);
    await asUser(a.user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), { now: NOW });
    await expect(counts(b.user)).resolves.toStrictEqual(before);
  });

  it('refuses a start date in the future or not a date', async () => {
    const { user } = await busyOwner('reset-date');
    expect([
      await resetOutcome(user, '2026-12-05'),
      await resetOutcome(user, '1 Nov'),
      await resetOutcome(user, '2026-02-30'),
    ]).toStrictEqual(['invalid_input', 'invalid_input', 'invalid_input']);
  });
});
