/**
 * Owners with a row in every owner table, and digests of everything the database holds about an
 * owner, for the account deletion tests. Rows are synthetic; every helper takes the users it acts
 * on, so nothing is shared between test files.
 */
import { createAgentToken, createDevice } from '../../../src/access.ts';
import { one } from '../../../src/db.ts';
import { resolveDeviceToken } from '../../../src/system.ts';
import { seedFeedLineage } from '../../support/bank-feed-fixture.ts';
import { seedRecurringDecision } from '../../support/recurring-fixture.ts';
import { seedEntitlement } from '../../support/billing-fixture.ts';
import { seedNewsSubscriber } from '../../support/news-fixture.ts';
import { replay, scenarioLedger } from '../engine/scenario-kit.ts';
import { asUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

/** Every `nett` table with an owner_id, from the catalog: a table added later is in it at once. */
export async function ownerTables(): Promise<string[]> {
  const rows = await testSql()<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p')
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    order by c.relname`;
  return rows.map((r) => r.relname);
}

/** Every `nett` table without an owner_id. */
export async function unownedTables(): Promise<string[]> {
  const rows = await testSql()<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
    order by c.relname`;
  return rows.map((r) => r.relname);
}

/**
 * Owner tables whose owner_id is not a foreign key to auth.users with ON DELETE CASCADE. Deleting
 * the auth user removes an owner's rows only through these keys, so this must be empty.
 */
export async function ownerTablesWithoutCascade(): Promise<string[]> {
  const rows = await testSql()<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'nett' and c.relkind in ('r', 'p')
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'owner_id' and not a.attisdropped)
      and not exists (
        select 1 from pg_constraint k
        join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
        where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = 'auth.users'::regclass
          and k.confdeltype = 'c' and a.attname = 'owner_id' and cardinality(k.conkey) = 1)
    order by c.relname`;
  return rows.map((r) => r.relname);
}

function quoted(table: string): string {
  return `nett."${table.replaceAll('"', '""')}"`;
}

/** The owner's rows per owner table (read past RLS). */
export async function rowsPerTable(owner: string): Promise<Record<string, number>> {
  const tables = await ownerTables();
  const each = await Promise.all(
    tables.map(async (t) => {
      const [row] = await testSql().unsafe<{ n: number }[]>(
        `select count(*)::int as n from ${quoted(t)} where owner_id = $1`,
        [owner],
      );
      return [t, row?.n ?? 0] as const;
    }),
  );
  return Object.fromEntries(each);
}

/**
 * Rows anywhere in schema `nett` that mention the id at all, in any column (an actor id, a JSON
 * detail, a reference), per table. After a deletion nothing may still point at the person but the
 * follow-ups the deletion queued for vendors (nett.deletion_followups, D-180).
 */
export async function mentionsAnywhere(id: string): Promise<Record<string, number>> {
  const tables = [...(await ownerTables()), ...(await unownedTables())];
  const each = await Promise.all(
    tables.map(async (t) => {
      const [row] = await testSql().unsafe<{ n: number }[]>(
        `select count(*)::int as n from ${quoted(t)} x where strpos(to_jsonb(x)::text, $1) > 0`,
        [id],
      );
      return [t, row?.n ?? 0] as const;
    }),
  );
  return Object.fromEntries(each.filter(([, n]) => n > 0));
}

/** One digest per owner table of the owner's rows (every column), and of their auth user and sessions. */
export async function digests(owner: string): Promise<Record<string, string>> {
  const tables = await ownerTables();
  const each = await Promise.all(
    tables.map(async (t) => {
      const [row] = await testSql().unsafe<{ d: string }[]>(
        `select md5(coalesce(string_agg(to_jsonb(x)::text, E'\\n' order by to_jsonb(x)::text), '')) as d
         from ${quoted(t)} x where owner_id = $1`,
        [owner],
      );
      return [t, row?.d ?? ''] as const;
    }),
  );
  const [user] = await testSql()<{ d: string }[]>`
    select md5(coalesce(string_agg(to_jsonb(u)::text, ''), '')) as d from auth.users u where id = ${owner}`;
  const [sessions] = await testSql()<{ d: string }[]>`
    select md5(coalesce(string_agg(to_jsonb(s)::text, '' order by s.id), '')) as d
    from auth.sessions s where user_id = ${owner}`;
  return { ...Object.fromEntries(each), 'auth.users': user?.d ?? '', 'auth.sessions': sessions?.d ?? '' };
}

export interface FullOwner {
  user: TestUser;
  /** Their phone's SMS token and their agent token (to show both stop working). */
  device: string;
  agent: string;
  /** A sign-in session (auth.sessions), as GoTrue keeps it. */
  session: string;
}

/**
 * Plan, goals, investments, cash, rules and alerts: the owner tables a month of statements and SMS
 * leaves empty. Written as postgres (past RLS), synthetic values only.
 */
async function fillTheRest(user: TestUser, deviceToken: string): Promise<void> {
  const sql = testSql();
  const owner = user.userId;
  const device = await resolveDeviceToken(sql, deviceToken);
  const [cash] = await sql<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${owner} and system_role = 'cash_wallet'`;
  const [groceries] = await sql<{ id: string }[]>`
    select id from nett.accounts where owner_id = ${owner} and name = 'Groceries'`;
  await sql`
    insert into nett.oauth_grants (owner_id, client_id, client_name, scope)
    values (${owner}, ${`client-${owner.slice(0, 8)}`}, 'Sample agent app', 'read')`;
  await sql`
    insert into nett.push_subscriptions (owner_id, endpoint, p256dh, auth)
    values (${owner}, ${`https://push.example.test/${owner}`}, 'sample-p256dh', 'sample-auth')`;
  await sql`
    insert into nett.apns_tokens (owner_id, token, environment)
    values (${owner}, ${owner.replaceAll('-', '').repeat(2)}, 'development')`;
  await sql`
    insert into nett.ingest_rate (owner_id, device_id, minute, calls)
    values (${owner}, ${device?.deviceId ?? null}, date_trunc('minute', now()), 3)`;
  await sql`
    insert into nett.app_rate (owner_id, minute, requests, writes)
    values (${owner}, date_trunc('minute', now()), 2, 1)`;
  await sql`
    insert into nett.notifications (owner_id, kind, title, body, url)
    values (${owner}, 'digest', 'Sample digest', 'Two questions are waiting', '/questions')`;
  await sql`
    insert into nett.cash_counts (owner_id, account_id, counted_minor, expected_minor, gap_minor)
    values (${owner}, ${cash?.id ?? null}, 150000, 150000, 0)`;
  await sql`
    insert into nett.category_caps (owner_id, category_account_id, cap_minor, currency)
    values (${owner}, ${groceries?.id ?? null}, 2500000, 'LKR')`;
  await sql`insert into nett.projects (owner_id, name, budget_minor, currency) values (${owner}, 'Sample project', 1000000, 'LKR')`;
  await sql`
    insert into nett.goals (owner_id, name, currency, target_mode, target_minor)
    values (${owner}, 'Sample goal', 'LKR', 'fixed', 50000000)`;
  const [fund] = await sql<{ id: string }[]>`
    insert into nett.accounts (owner_id, kind, name, currency) values (${owner}, 'investment', 'Sample fund', 'LKR')
    returning id`;
  const [holding] = await sql<{ id: string }[]>`
    insert into nett.holdings (owner_id, account_id, kind, name, currency, units_micro)
    values (${owner}, ${fund?.id ?? null}, 'mmf', 'Sample fund units', 'LKR', 1000000000) returning id`;
  await sql`
    insert into nett.holding_prices (owner_id, holding_id, price_micro, as_of, source)
    values (${owner}, ${holding?.id ?? null}, 12500000, '2026-11-30', 'manual')`;
  await sql`
    insert into nett.income_profiles (owner_id, account_id, is_salary, expected_day)
    select ${owner}, id, true, 25 from nett.accounts where owner_id = ${owner} and system_role = 'other_income'`;
  await sql`
    insert into nett.pay_cycles (owner_id, starts_on, ends_on, income_minor, currency)
    values (${owner}, '2026-11-25', '2026-12-24', 25000000, 'LKR')`;
  await sql`
    insert into nett.shared_bill_templates (owner_id, name, match_pattern, my_category_account_id, shares)
    values (${owner}, 'Sample shared bill', 'SAMPLE TELECOM', ${groceries?.id ?? null}, '[]'::jsonb)`;
  await sql`
    insert into nett.rules (owner_id, match_field, match_op, pattern, direction, action, created_via)
    values (${owner}, 'merchant', 'equals', 'SAMPLE MARKET', 'debit',
            ${sql.json({ type: 'categorize', categoryId: groceries?.id ?? '' })}, 'manual')`;
  await sql`
    insert into nett.fee_patterns (owner_id, bank_code, kind, remainder_minor, decision)
    values (${owner}, 'sampath', 'atm_folded', 3000, 'split_fee')`;
  await sql`
    insert into nett.audit_log (owner_id, actor_type, actor_id, action, outcome, detail)
    values (${owner}, 'web', 'sample-session', 'web.update_profile', 'ok', '{}')`;
  await fillAi(owner);
  await seedRecurringDecision(user);
  await seedEntitlement(owner);
  await seedNewsSubscriber(owner);
}

/**
 * AI questions and memory (docs/ai.md §13): a model call, a decision, a job, a remembered fact with
 * its person, and its pre-fill, on one of the month's payments and its question.
 */
async function fillAi(owner: string): Promise<void> {
  const sql = testSql();
  const [question] = await sql<{ id: string; transaction_id: string }[]>`
    select id, transaction_id from nett.questions
    where owner_id = ${owner} and transaction_id is not null and status = 'open'
    order by id limit 1`;
  if (question === undefined) throw new Error('fillAi: the scenario raised no open question about a payment');
  const [person] = await sql<{ id: string }[]>`
    insert into nett.accounts (owner_id, kind, name) values (${owner}, 'person', 'Sample Friend') returning id`;
  const [call] = await sql<{ id: string }[]>`
    insert into nett.ai_calls (owner_id, kind, model, prompt_version, price_version, started_at, latency_ms, outcome)
    values (${owner}, 'category', 'gpt-6-luna', 'sample-1', 'sample-1', now(), 900, 'ok') returning id`;
  await sql`
    insert into nett.ai_decisions (owner_id, call_id, transaction_id, question_id, needs_owner_bps,
                                   business_known_bps, thresholds, threshold_version, outcome)
    values (${owner}, ${call?.id ?? null}, ${question.transaction_id}, ${question.id}, 2000, 4000,
            '{}'::jsonb, 'sample-1', 'asked')`;
  await sql`
    insert into nett.ai_jobs (owner_id, question_id, transaction_id)
    values (${owner}, ${question.id}, ${question.transaction_id})`;
  const [fact] = await sql<{ id: string }[]>`
    insert into nett.memory_facts (owner_id, fact, original_words, source_transaction_id, source_date, created_via)
    values (${owner}, 'Sample Friend shares the phone bill.', 'my friend and I share it',
            ${question.transaction_id}, '2026-11-20', 'seed')
    returning id`;
  await sql`
    insert into nett.memory_fact_people (owner_id, fact_id, person_id)
    values (${owner}, ${fact?.id ?? null}, ${person?.id ?? null})`;
  await sql`
    insert into nett.ai_proposals (owner_id, question_id, transaction_id, source, memory_fact_id, subject_fingerprint)
    values (${owner}, ${question.id}, ${question.transaction_id}, 'memory', ${fact?.id ?? null}, 'sample')`;
  // A learned statement layout (D-131), learned by that call.
  await sql`
    insert into nett.learned_formats (owner_id, kind, layout_key, bank_code, template, template_schema, status,
                                      call_id, prompt_version)
    values (${owner}, 'statement', ${'0'.repeat(64)}, 'samplebank', '{"schema":1}'::jsonb, 1, 'active',
            ${call?.id ?? null}, 'format-1')`;
  await sql`
    insert into nett.sms_senders (owner_id, sender, account_id)
    select ${owner}, 'SAMPLEBNK', id from nett.accounts
    where owner_id = ${owner} and kind = 'bank' order by created_at, id limit 1`;
}

/** A user with a month of statements and SMS, a phone, an agent, a session and a row in every owner table. */
export async function fullOwner(label: string): Promise<FullOwner> {
  const ledger = await scenarioLedger(label);
  await replay(ledger, 'two-bank-nov-2026');
  const { user } = ledger;
  const device = await asUser(user, async (ctx) => createDevice(ctx, 'Sample phone'));
  const agent = await asUser(user, async (ctx) =>
    createAgentToken(ctx, { name: 'Sample agent', scope: 'read_write' }),
  );
  await fillTheRest(user, device.token);
  await asUser(user, async (ctx) => {
    const line = one(
      await ctx.tx<{ account_id: string; transaction_id: string }[]>`
      select l.account_id, l.transaction_id from nett.ledger_lines l
      join nett.accounts a on a.id = l.account_id
      where a.kind in ('bank', 'credit_card') and l.statement_row_id is not null
      order by l.id limit 1`,
    );
    await seedFeedLineage(ctx, line.account_id, line.transaction_id);
  });
  const session = crypto.randomUUID();
  await testSql()`
    insert into auth.sessions (id, user_id, created_at, not_after) values (${session}, ${user.userId}, now(), null)`;
  return { user, device: device.token, agent: agent.token, session };
}

/** Owner tables the owner has no row in: empty when fullOwner covers every table. */
export async function emptyTables(owner: string): Promise<string[]> {
  const rows = await rowsPerTable(owner);
  return Object.entries(rows)
    .filter(([, n]) => n === 0)
    .map(([t]) => t);
}
