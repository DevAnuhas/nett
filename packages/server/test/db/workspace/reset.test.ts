/**
 * Start over (workspace.resetWorkspace): wipes the owner's ledger in one transaction, keeps who
 * they are and how they reach Nett, and works the same the second time. Each test owns its users.
 */
import { PostgresError } from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createAgentToken, createDevice } from '../../../src/access.ts';
import { NettError } from '../../../src/errors.ts';
import { resolveAgentToken, resolveDeviceToken } from '../../../src/system.ts';
import {
  resetWorkspace,
  workspaceCounts,
  WORKSPACE_TABLES,
  WORKSPACE_UNOWNED_TABLES,
} from '../../../src/workspace.ts';
import { asUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { replay, scenarioLedger } from '../engine/scenario-kit.ts';

const NOW = new Date('2026-12-04T10:00:00+05:30');

/** Rows per owner table (the dry run's numbers). */
async function counts(user: TestUser): Promise<Record<string, number>> {
  const result = await asUser(user, async (ctx) => workspaceCounts(ctx));
  return Object.fromEntries([...result.wiped, ...result.kept].map((t) => [t.table, t.rows]));
}

/** Every `nett` table with an owner_id, from the catalog. */
async function ownerTables(): Promise<string[]> {
  const rows = await testSql()<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p')
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    order by c.relname`;
  return rows.map((r) => r.relname);
}

/** Every `nett` table, owned or not. */
async function allTables(): Promise<string[]> {
  const rows = await testSql()<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p') order by c.relname`;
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

/** One digest of the owner's rows in a `nett` table, every column (read past RLS, as the owner sees nothing else). */
async function tableDigest(table: string, owner: string, drop: readonly string[] = []): Promise<string> {
  const row = `(to_jsonb(x) - ${drop.length === 0 ? `'{}'::text[]` : `array[${drop.map((c) => `'${c}'`).join(', ')}]`})::text`;
  const [found] = await testSql().unsafe<{ d: string }[]>(
    `select md5(coalesce(string_agg(${row}, E'\\n' order by ${row}), '')) as d
     from nett."${table.replaceAll('"', '""')}" x where owner_id = $1`,
    [owner],
  );
  return found?.d ?? '';
}

/** Every owner table of the owner, row for row, and their auth user. */
async function digests(owner: string): Promise<Record<string, string>> {
  const tables = await ownerTables();
  const each = await Promise.all(tables.map(async (t) => [t, await tableDigest(t, owner)] as const));
  return { ...Object.fromEntries(each), 'auth.users': await authDigest(owner) };
}

async function authDigest(owner: string): Promise<string> {
  const [row] = await testSql()<
    { d: string }[]
  >`select md5(to_jsonb(u)::text) as d from auth.users u where id = ${owner}`;
  return row?.d ?? '';
}

/**
 * The kept tables, row for row. The profile may change only in what a reset sets (onboarding, the
 * start date, the touch); the activity log only grows, so its earlier rows are compared.
 */
async function keptDigests(owner: string): Promise<Record<string, string>> {
  const whole = ['devices', 'agent_tokens', 'oauth_grants', 'push_subscriptions', 'ingest_rate'];
  const each = await Promise.all(whole.map(async (t) => [t, await tableDigest(t, owner)] as const));
  const [log] = await testSql()<{ d: string }[]>`
    select md5(coalesce(string_agg(to_jsonb(x)::text, E'\n' order by x.id), '')) as d
    from nett.audit_log x where owner_id = ${owner} and action <> 'workspace.reset'`;
  return {
    ...Object.fromEntries(each),
    profiles: await tableDigest('profiles', owner, ['onboarding', 'track_from', 'updated_at']),
    audit_log: log?.d ?? '',
  };
}

/** How the owner reaches Nett, beyond a phone and a token: a connected app, alerts, a rate counter. */
async function withReachRows(user: TestUser, device: string): Promise<void> {
  const found = await resolveDeviceToken(testSql(), device);
  await testSql()`
    insert into nett.oauth_grants (owner_id, client_id, client_name, scope)
    values (${user.userId}, ${`client-${user.userId.slice(0, 8)}`}, 'Sample agent app', 'read')`;
  await testSql()`
    insert into nett.push_subscriptions (owner_id, endpoint, p256dh, auth)
    values (${user.userId}, ${`https://push.example.test/${user.userId}`}, 'sample-p256dh', 'sample-auth')`;
  await testSql()`
    insert into nett.ingest_rate (owner_id, device_id, minute, calls)
    values (${user.userId}, ${found?.deviceId ?? null}, date_trunc('minute', now()), 3)`;
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, actor_id, action, outcome, detail)
    values (${user.userId}, 'web', 'sample-session', 'web.update_profile', 'ok', '{}')`;
}

/** The SQLSTATE a statement failed with. */
function sqlState(error: unknown): string {
  return error instanceof PostgresError ? error.code : String(error);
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

  it('accounts for every `nett` table: wiped, kept, or listed as belonging to no owner', async () => {
    const owned = Object.keys(WORKSPACE_TABLES);
    const unowned = Object.keys(WORKSPACE_UNOWNED_TABLES);
    const listed = [...owned, ...unowned];
    expect({
      everyTableListedOnce: listed.toSorted(),
      noTableInTwoLists: owned.filter((t) => unowned.includes(t)),
    }).toStrictEqual({ everyTableListedOnce: await allTables(), noTableInTwoLists: [] });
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

  it('refuses the demo in the database too, whatever calls it', async () => {
    const { user } = await busyOwner('reset-demo-sql');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    const before = await counts(user);
    const code = await asUser(user, async (ctx) => {
      await ctx.tx`select nett.reset_my_workspace('2026-11-01'::date)`;
      return 'ok';
    }).catch(sqlState);
    expect([code, await counts(user)]).toStrictEqual(['42501', before]);
  });

  it('touches only the signed-in owner', async () => {
    const a = await busyOwner('reset-a');
    const b = await busyOwner('reset-b');
    const before = await counts(b.user);
    await asUser(a.user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), { now: NOW });
    await expect(counts(b.user)).resolves.toStrictEqual(before);
  });

  it('leaves another owner and a demo row for row as they were, and keeps the owner’s kept rows exactly', async () => {
    const a = await busyOwner('reset-rows-a');
    const b = await busyOwner('reset-rows-b');
    const demo = await busyOwner('reset-rows-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.user.userId}`;
    await Promise.all([a, b].map(async ({ user, device }) => withReachRows(user, device)));
    const before = {
      b: await digests(b.user.userId),
      aKept: await keptDigests(a.user.userId),
      aAuth: await authDigest(a.user.userId),
    };
    await asUser(a.user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-11-01' }), { now: NOW });
    // The nightly demo wipe shares the same delete: it must not reach past its owner either.
    await testSql()`select nett.wipe_demo_owner(${demo.user.userId})`;
    expect({
      b: await digests(b.user.userId),
      aKept: await keptDigests(a.user.userId),
      aAuth: await authDigest(a.user.userId),
    }).toStrictEqual(before);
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
