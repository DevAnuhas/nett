/**
 * Probes for the RLS isolation suite. Each returns the list of violations (empty = isolated), so a
 * failing test names exactly which table, view or function leaks.
 */
import { withUser } from '../../../src/db.ts';
import type { TxSql } from '../../../src/db.ts';
import { codeOf } from '../platform/outcomes.ts';
import { testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

/** Security-definer functions that `authenticated` may call: each only ever acts on auth.uid(). */
const AUTHENTICATED_DEFINERS = new Set([
  'my_email',
  'claim_push_subscription',
  'unregister_apns_token',
  'claim_apns_canary',
  'lock_apns_canary_target',
  'revoke_owner_apns_tokens',
  'lock_access_revocation',
  // Start over: counts and wipes only auth.uid()'s rows (statement rows are immutable to
  // authenticated, so the wipe needs the definer), and refuses the demo workspace.
  'my_workspace_counts',
  'reset_my_workspace',
  // AI (docs/ai.md §13.9): Nett's gate and spend, and whether the caller is an admin. Each reads
  // only Nett's own rows or auth.uid()'s admin row, and refuses a caller with no owner.
  'ai_gate',
  'is_admin',
  // AI (D-122): settles a model call's reserved ai_calls row, once, and only a row of auth.uid()'s
  // that is still in flight (the table stays add-only for the owner's role).
  'ai_settle_call',
  'ai_reserve_budget',
  'ai_lock_category_owner',
  'ai_explain_rate_anchor',
  // Learned formats (D-131): the learning rate's anchor, counted like Explain's, auth.uid()'s only.
  'ai_format_rate_anchor',
  // Operator-only aggregate reporting and settings. Both check the caller's membership.
  'admin_ai_snapshot',
  'admin_ai_settings',
  'admin_capture_formats',
  'published_merchant_logos',
  // Billing (docs/admin.md): aggregates only, refuses anyone not in nett.admins.
  'admin_billing_snapshot',
  // Sign in with Apple (docs/sign-in-providers.md §3-4): secret expiries and queue depths only,
  // refuses anyone not in nett.admins.
  'admin_sign_in_snapshot',
]);

/** Row filter for the copy-insert probe where a trigger would reject the row before RLS sees it. */
const COPY_FILTER: Record<string, string> = {
  // ledger_lines_shape rejects clear_state on a place it cannot see (B cannot see A's bank).
  ledger_lines: 'clear_state is null',
};

/**
 * Project-wide tables with no owner (no owner_id): RLS forced and no policies, so no user role can
 * reach them at all; only security-definer functions do, and each has its own test
 * (auth_email_sends: platform/auth-email-sends.test.ts; storage_sweeps:
 * platform/storage-sweep.test.ts; the AI tables: ai/schema.test.ts and ai/gate.test.ts). Every
 * other table is per owner.
 */
export const SYSTEM_TABLES: ReadonlySet<string> = new Set([
  'auth_email_sends',
  'storage_sweeps',
  'apns_registration_fences',
  'admins',
  'ai_settings',
  'ai_budget_reservations',
  'ai_spend_daily',
  'ai_daily_stats',
  // Billing and the hourly jobs (billing/schema.test.ts, jobs/schema.test.ts).
  'billing_events',
  'billing_daily',
  'job_runs',
  'deletion_followups',
  // Sign in with Apple's secret expiries (auth/apple-schema.test.ts).
  'key_expiries',
]);

/**
 * Per-owner tables only the system path reaches: an owner_id, RLS forced, no policies and no
 * privilege for `authenticated`, so the owner can neither read nor write their own rows (each has
 * its own test). nett.apple_sign_in_tokens: auth/apple-schema.test.ts.
 */
export const SYSTEM_OWNER_TABLES: ReadonlySet<string> = new Set(['apple_sign_in_tokens']);

/**
 * Per-owner tables the owner may only read: one select policy, and no insert, update or delete
 * privilege for `authenticated` (a security-definer function on the system path writes them).
 * nett.entitlements: docs/billing.md §3.
 */
const OWNER_READ_TABLES = new Set(['entitlements']);

const ADMIN_TABLES = new Set(['merchant_logo_sources', 'merchant_logo_assets']);

/** 'ok' = statement succeeded, 42501 = insufficient privilege / RLS violation. */
const OK_OR_NO_PRIVILEGE = new Set(['ok', '42501']);

/** The per-owner tables (or views) in `nett`: SYSTEM_TABLES are checked by rlsFlagViolations alone. */
export async function catalog(kind: 'BASE TABLE' | 'VIEW'): Promise<string[]> {
  const rows = await testSql()<{ name: string }[]>`
    select table_name as name from information_schema.tables
    where table_schema = 'nett' and table_type = ${kind} order by 1`;
  return rows
    .map((r) => r.name)
    .filter((name) => !SYSTEM_TABLES.has(name) && !ADMIN_TABLES.has(name) && !SYSTEM_OWNER_TABLES.has(name));
}

/** Runs `fn` as the user in its own transaction; returns 'ok' or the error code. */
export async function attempt(user: TestUser, fn: (tx: TxSql) => Promise<unknown>): Promise<string> {
  try {
    await withUser(testSql(), { type: 'web', userId: user.userId }, async ({ tx }) => fn(tx));
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

async function countAs(user: TestUser, object: string, where: 'foreign' | 'all'): Promise<number> {
  return withUser(testSql(), { type: 'web', userId: user.userId }, async ({ tx }) => {
    const rows =
      where === 'foreign'
        ? await tx<{ n: number }[]>`
            select count(*)::integer as n from ${tx(`nett.${object}`)} where owner_id is distinct from ${user.userId}`
        : await tx<{ n: number }[]>`select count(*)::integer as n from ${tx(`nett.${object}`)}`;
    return rows[0]?.n ?? -1;
  });
}

export async function rowCounts(owner: TestUser, tables: readonly string[]): Promise<Record<string, number>> {
  const entries = await Promise.all(
    tables.map(async (t) => {
      const rows = await testSql()<{ n: number }[]>`
        select count(*)::integer as n from ${testSql()(`nett.${t}`)} where owner_id = ${owner.userId}`;
      return [t, rows[0]?.n ?? 0] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * Tables without RLS, FORCE RLS, an owner_id column, or select+insert policies. A system table must
 * instead have no owner_id and no policies at all; a system-owner table an owner_id and no policies;
 * an owner-read table exactly one policy.
 */
export async function rlsFlagViolations(): Promise<string[]> {
  const rows = await testSql()<
    { name: string; rls: boolean; forced: boolean; owner_col: boolean; policies: number }[]
  >`
    select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
           exists (select 1 from information_schema.columns k
                   where k.table_schema = 'nett' and k.table_name = c.relname and k.column_name = 'owner_id') as owner_col,
           (select count(*)::integer from pg_policies p where p.schemaname = 'nett' and p.tablename = c.relname) as policies
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'nett' and c.relkind in ('r', 'p') order by 1`;
  return rows
    .filter((r) => {
      if (!r.rls || !r.forced) return true;
      if (SYSTEM_TABLES.has(r.name)) return r.owner_col || r.policies !== 0;
      if (SYSTEM_OWNER_TABLES.has(r.name)) return !r.owner_col || r.policies !== 0;
      if (ADMIN_TABLES.has(r.name)) return r.owner_col || r.policies !== 1;
      if (OWNER_READ_TABLES.has(r.name)) return !r.owner_col || r.policies !== 1;
      return !r.owner_col || r.policies < 2;
    })
    .map((r) => r.name);
}

/** Tables where either user has no fixture row (the probes would be vacuous there). */
export async function fixtureGaps(users: readonly TestUser[], tables: readonly string[]): Promise<string[]> {
  const counts = await Promise.all(users.map(async (u) => rowCounts(u, tables)));
  return tables.filter((t) => counts.some((c) => (c[t] ?? 0) === 0));
}

/** Tables/views where `user` sees a row owned by someone else. */
export async function foreignRowsVisible(user: TestUser, objects: readonly string[]): Promise<string[]> {
  const counts = await Promise.all(objects.map(async (o) => [o, await countAs(user, o, 'foreign')] as const));
  return counts.filter(([, n]) => n !== 0).map(([o]) => o);
}

/** Tables where `user` sees nothing at all (would make the other probes vacuous). */
export async function ownRowsInvisible(user: TestUser, tables: readonly string[]): Promise<string[]> {
  const counts = await Promise.all(tables.map(async (t) => [t, await countAs(user, t, 'all')] as const));
  return counts.filter(([, n]) => n === 0).map(([t]) => t);
}

/**
 * Tables where `attacker` can insert a row owned by `victim`: a minimal row (owner_id only; RLS
 * runs before NOT NULL checks) and a full copy of one of the victim's real rows.
 */
export async function foreignInsertsAllowed(
  attacker: TestUser,
  victim: TestUser,
  tables: readonly string[],
): Promise<string[]> {
  const identity = await testSql()<{ table_name: string; column_name: string }[]>`
    select table_name, column_name from information_schema.columns
    where table_schema = 'nett' and is_identity = 'YES' and identity_generation = 'ALWAYS'`;
  const results = await Promise.all(
    tables.map(async (t) => {
      const minimal = await attempt(
        attacker,
        async (tx) => tx`insert into ${tx(`nett.${t}`)} (owner_id) values (${victim.userId})`,
      );
      const [template] = await testSql()<{ row: Record<string, unknown> }[]>`
        select to_jsonb(x) as row from ${testSql()(`nett.${t}`)} x
        where owner_id = ${victim.userId} and ${testSql().unsafe(COPY_FILTER[t] ?? 'true')} limit 1`;
      const row = template?.row ?? {};
      const generated = new Set(identity.filter((c) => c.table_name === t).map((c) => c.column_name));
      const columns = Object.keys(row).filter((c) => !generated.has(c));
      const copy = await attempt(
        attacker,
        async (tx) => tx`
        insert into ${tx(`nett.${t}`)} (${tx(columns)})
        select ${tx(columns)} from jsonb_populate_record(null::${tx(`nett.${t}`)}, ${tx.json(row)})`,
      );
      return { t, minimal, copy };
    }),
  );
  return results
    .filter((r) => r.minimal !== '42501' || r.copy !== '42501')
    .map((r) => `${r.t}: ${r.minimal}/${r.copy}`);
}

/** Tables where `attacker`'s update or delete reaches any of `victim`'s rows. */
export async function foreignRowsWritable(
  attacker: TestUser,
  victim: TestUser,
  tables: readonly string[],
): Promise<string[]> {
  const reach = async (t: string, op: 'update' | 'delete'): Promise<string> =>
    attempt(attacker, async (tx) => {
      const rows =
        op === 'update'
          ? await tx`update ${tx(`nett.${t}`)} set owner_id = owner_id where owner_id = ${victim.userId} returning 1`
          : await tx`delete from ${tx(`nett.${t}`)} where owner_id = ${victim.userId} returning 1`;
      if (rows.length > 0) throw new Error(`${op} reached ${rows.length} rows`);
    });
  const results = await Promise.all(
    tables.map(async (t) => ({ t, update: await reach(t, 'update'), del: await reach(t, 'delete') })),
  );
  return results
    .filter((r) => !OK_OR_NO_PRIVILEGE.has(r.update) || !OK_OR_NO_PRIVILEGE.has(r.del))
    .map((r) => `${r.t}: ${r.update}/${r.del}`);
}

/** Tables where `attacker` can re-own its rows to `victim`. */
export async function handOverAllowed(
  attacker: TestUser,
  victim: TestUser,
  tables: readonly string[],
): Promise<string[]> {
  const results = await Promise.all(
    tables.map(async (t) => ({
      t,
      outcome: await attempt(
        attacker,
        async (tx) =>
          tx`update ${tx(`nett.${t}`)} set owner_id = ${victim.userId} where owner_id = ${attacker.userId}`,
      ),
    })),
  );
  return results.filter((r) => r.outcome !== '42501').map((r) => `${r.t}: ${r.outcome}`);
}

/** Tables anon has any privilege on, plus schema usage for anon/public. */
export async function anonPrivileges(tables: readonly string[]): Promise<string[]> {
  const rows = await testSql()<{ name: string; usable: boolean }[]>`
    select t as name, has_table_privilege('anon', 'nett.' || t, 'select, insert, update, delete') as usable
    from unnest(${tables}::text[]) t`;
  const [schema] = await testSql()<{ anon: boolean; pub: boolean }[]>`
    select has_schema_privilege('anon', 'nett', 'usage') as anon, has_schema_privilege('public', 'nett', 'usage') as pub`;
  return [
    ...rows.filter((r) => r.usable).map((r) => r.name),
    ...(schema?.anon === false ? [] : ['schema usage: anon']),
    ...(schema?.pub === false ? [] : ['schema usage: public']),
  ];
}

/** What an anon session gets when it touches the `nett` schema. */
export async function anonQueryOutcome(): Promise<string> {
  try {
    await testSql().begin(async (tx) => {
      await tx.unsafe('set local role anon');
      await tx`select 1 from nett.profiles limit 1`;
    });
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

export interface DefinerReport {
  names: string[];
  violations: string[];
}

/** Security-definer functions in `nett`, and those executable by anon/public or wrongly by authenticated. */
export async function definerFunctions(): Promise<DefinerReport> {
  const rows = await testSql()<{ name: string; anon: boolean; authed: boolean; pub: boolean }[]>`
    select p.proname as name,
           has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('authenticated', p.oid, 'execute') as authed,
           exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'nett' and p.prosecdef order by 1`;
  return {
    names: rows.map((r) => r.name),
    violations: rows
      .filter((r) => r.anon || r.pub || (r.authed && !AUTHENTICATED_DEFINERS.has(r.name)))
      .map((r) => r.name),
  };
}

/** `nett` views that would run with the view owner's rights (bypassing the caller's RLS). */
export async function nonInvokerViews(): Promise<string[]> {
  const rows = await testSql()<{ name: string; invoker: boolean }[]>`
    select c.relname as name, coalesce('security_invoker=true' = any(c.reloptions), false) as invoker
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'nett' and c.relkind in ('v', 'm') order by 1`;
  return rows.filter((r) => !r.invoker).map((r) => r.name);
}

/** The attacker inserts a ledger line in its own transaction pointing at the victim's bank account. */
export async function crossOwnerReference(attacker: TestUser, victim: TestUser): Promise<string> {
  const [bank] = await testSql()<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${victim.userId} and kind = 'bank' limit 1`;
  return attempt(attacker, async (tx) => {
    const [txn] = await tx<{ id: string }[]>`
      insert into nett.transactions (kind, state, source, purchase_date, description)
      values ('purchase', 'estimated', 'manual', '2026-11-20', 'Cross-owner attempt') returning id`;
    const [cat] = await tx<{ id: string }[]>`select id from nett.accounts where name = 'Groceries'`;
    await tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency)
             values (${txn?.id ?? null}, ${bank?.id ?? null}, -100, 'LKR'), (${txn?.id ?? null}, ${cat?.id ?? null}, 100, 'LKR')`;
  });
}

const TOKEN_FUNCTIONS: readonly [string, (user: TestUser) => string[]][] = [
  ['select * from nett.resolve_device_token($1)', (u) => [u.userId]],
  ['select * from nett.resolve_agent_token($1)', (u) => [u.userId]],
  ['select * from nett.resolve_oauth_grant($1::uuid, $2)', (u) => [u.userId, 'client']],
  ['select nett.bootstrap_owner($1::uuid)', (u) => [u.userId]],
];

/** Outcome of calling each server-only function as `authenticated`. */
export async function serverOnlyFunctionOutcomes(user: TestUser): Promise<string[]> {
  return Promise.all(
    TOKEN_FUNCTIONS.map(async ([query, params]) =>
      attempt(user, async (tx) => tx.unsafe(query, params(user))),
    ),
  );
}
