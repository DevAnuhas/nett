/**
 * A row in every `nett` table for one user, written through withUser (RLS applies), so the
 * isolation suite has something of A's to attack from B. When a migration adds a table, add a row
 * for it here: the suite fails with "fixture has no rows" until you do. Synthetic data only.
 */
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { seedFeedLineage } from '../../support/bank-feed-fixture.ts';
import { writeEntitlement } from '../../../src/system.ts';
import { testSql } from '../helpers.ts';

async function firstId(query: Promise<readonly { id: string }[]>, what: string): Promise<string> {
  return one(await query, what).id;
}

async function category(ctx: Ctx, name: string): Promise<string> {
  return firstId(
    ctx.tx<{ id: string }[]>`select id from nett.accounts where kind = 'expense' and name = ${name}`,
    name,
  );
}

async function seedPlaces(ctx: Ctx) {
  const { tx } = ctx;
  const bank = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.accounts (kind, name, currency, bank_code) values ('bank', 'Fixture bank', 'LKR', 'combank') returning id`,
    'bank',
  );
  const income = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.accounts (kind, name) values ('income', 'Fixture salary') returning id`,
    'income',
  );
  const person = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.accounts (kind, name) values ('person', 'Sample Friend') returning id`,
    'person',
  );
  const investment = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.accounts (kind, name, currency) values ('investment', 'Fixture fund', 'LKR') returning id`,
    'investment',
  );
  const cash = await firstId(
    tx<{ id: string }[]>`select id from nett.accounts where system_role = 'cash_wallet'`,
    'cash',
  );
  await tx`insert into nett.account_aliases (account_id, kind, value) values (${bank}, 'card_last4', '1234')`;
  return { bank, income, person, investment, cash, eatingOut: await category(ctx, 'Eating out') };
}

/** 64 hex chars, shaped like a sha256 token hash. */
function fakeHash(): string {
  return crypto.randomUUID().replaceAll('-', '').repeat(2);
}

async function seedAccess(ctx: Ctx) {
  const { tx } = ctx;
  const device = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.devices (name, token_hash, token_prefix) values ('Fixture phone', ${fakeHash()}, 'nett_dev_fix') returning id`,
    'device',
  );
  await tx`insert into nett.ingest_rate (device_id, minute) values (${device}, date_trunc('minute', now()))`;
  await tx`insert into nett.app_rate (minute) values (date_trunc('minute', now()))`;
  await tx`insert into nett.apns_tokens (token, environment, device_id) values (${fakeHash()}, 'production', ${device})`;
  await tx`insert into nett.agent_tokens (name, scope, token_hash, token_prefix) values ('Fixture agent', 'read', ${fakeHash()}, 'nett_pat_fix')`;
  await tx`insert into nett.oauth_grants (client_id, scope) values (${`fixture-${crypto.randomUUID()}`}, 'read')`;
  await tx`insert into nett.push_subscriptions (endpoint, p256dh, auth)
           values (${`https://push.example.test/${crypto.randomUUID()}`}, ${'B'.repeat(87)}, ${'a'.repeat(22)})`;
  await tx`insert into nett.notifications (kind, title, body) values ('alert', 'Fixture', 'Synthetic notification')`;
  await tx`insert into nett.audit_log (actor_type, action, outcome) values ('web', 'test.fixture', 'ok')`;
  return { device };
}

async function seedLedger(ctx: Ctx, places: Awaited<ReturnType<typeof seedPlaces>>, device: string) {
  const { tx, userId } = ctx;
  const project = await firstId(
    tx<{ id: string }[]>`insert into nett.projects (name) values ('Fixture project') returning id`,
    'project',
  );
  const rule = await firstId(
    tx<{ id: string }[]>`insert into nett.rules (match_field, match_op, pattern, action, created_via)
       values ('merchant', 'equals', 'SAMPLE CAFE', ${tx.json({ type: 'categorize', categoryId: places.eatingOut })}, 'manual')
       returning id`,
    'rule',
  );
  const sms = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.originals (kind, fingerprint, sender, body, received_at, via, device_id)
       values ('sms', ${crypto.randomUUID()}, 'COMBANK', 'Synthetic fixture SMS', now(), 'test', ${device}) returning id`,
    'sms',
  );
  const file = await firstId(
    tx<{ id: string }[]>`insert into nett.originals (kind, fingerprint, storage_path, received_at, via)
       values ('statement', ${crypto.randomUUID()}, ${`${userId}/statements/2026/fixture.csv`}, now(), 'test') returning id`,
    'statement',
  );
  const purchase = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.transactions (kind, state, source, purchase_date, description, merchant, project_id, rule_id)
       values ('purchase', 'estimated', 'sms', '2026-11-17', 'SAMPLE CAFE', 'SAMPLE CAFE', ${project}, ${rule}) returning id`,
    'purchase',
  );
  const refund = await firstId(
    tx<{ id: string }[]>`insert into nett.transactions (kind, state, source, purchase_date, description)
       values ('refund', 'estimated', 'manual', '2026-11-18', 'SAMPLE CAFE refund') returning id`,
    'refund',
  );
  await tx`insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency) values
           (${purchase}, ${places.bank}, -85000, 'LKR'), (${purchase}, ${places.eatingOut}, 85000, 'LKR'),
           (${refund}, ${places.bank}, 1000, 'LKR'), (${refund}, ${places.eatingOut}, -1000, 'LKR')`;
  const imp = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.statement_imports (original_id, account_id, bank_code, format, status)
       values (${file}, ${places.bank}, 'combank', 'combank-csv-v1', 'reconciled') returning id`,
    'import',
  );
  const row = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.statement_rows (import_id, account_id, seq, txn_date, description, amount_minor, balance_minor, fingerprint, outcome)
       values (${imp}, ${places.bank}, 0, '2026-11-18', 'PURCHASE SAMPLE CAFE', -85000, 0, ${crypto.randomUUID()}, 'matched')
       returning id`,
    'statement row',
  );
  await tx`insert into nett.evidence (transaction_id, original_id, role) values (${purchase}, ${sms}, 'sms')`;
  await tx`insert into nett.evidence (transaction_id, statement_row_id, role) values (${purchase}, ${row}, 'statement_row')`;
  await tx`insert into nett.transaction_links (from_transaction_id, to_transaction_id, kind) values (${refund}, ${purchase}, 'refund_of')`;
  await tx`insert into nett.sms_events (original_id, kind, account_id, merchant, amount_minor, currency)
           values (${sms}, 'declined', ${places.bank}, 'SAMPLE FOOD DELIVERY', 125000, 'LKR')`;
  await tx`insert into nett.checkpoints (account_id, as_of, balance_minor, currency, import_id)
           values (${places.bank}, '2026-11-30', 0, 'LKR', ${imp})`;
  await tx`insert into nett.fx_rates (from_currency, to_currency, rate_ppm, source, observed_on)
           values ('USD', 'LKR', 346000000, 'default', '2026-11-17')`;
  await tx`insert into nett.fee_patterns (bank_code, kind, remainder_minor, decision) values ('sampath', 'atm_folded', 3000, 'split_fee')`;
  const question = await firstId(
    tx<{ id: string }[]>`insert into nett.questions (kind, prompt, options, transaction_id, dedupe_key)
       values ('categorize', 'Rs 850.00 at SAMPLE CAFE on 17 Nov. What was it?', '[]', ${purchase}, ${crypto.randomUUID()})
       returning id`,
    'question',
  );
  return { purchase, question };
}

/** AI questions and memory (docs/ai.md §13): a row in each owner table, linked as the code links them. */
async function seedAi(
  ctx: Ctx,
  places: Awaited<ReturnType<typeof seedPlaces>>,
  ledger: Awaited<ReturnType<typeof seedLedger>>,
) {
  const { tx } = ctx;
  const call = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.ai_calls (kind, model, prompt_version, price_version, started_at, latency_ms, outcome)
       values ('category', 'gpt-6-luna', 'fixture-1', 'fixture-1', now(), 1200, 'ok') returning id`,
    'ai call',
  );
  await tx`insert into nett.ai_decisions (call_id, transaction_id, question_id, needs_owner_bps, business_known_bps,
             top_category_id, top_category_bps, thresholds, threshold_version, outcome)
           values (${call}, ${ledger.purchase}, ${ledger.question}, 1000, 9000, ${places.eatingOut}, 9500,
                   ${tx.json({ needsOwnerBelowBps: 5000 })}, 'fixture-1', 'auto_filed')`;
  await tx`insert into nett.ai_jobs (question_id, transaction_id) values (${ledger.question}, ${ledger.purchase})`;
  const fact = await firstId(
    tx<
      { id: string }[]
    >`insert into nett.memory_facts (fact, original_words, merchant_key, merchant_label, split,
             source_transaction_id, source_date, created_via)
       values ('Sample cafe lunches are split with Sample Friend.', 'I split lunch with my friend', 'SAMPLE CAFE',
               'Sample Cafe', ${tx.json({ categoryId: places.eatingOut, myWeight: 1, shares: [{ personId: places.person, weight: 1 }] })},
               ${ledger.purchase}, '2026-11-17', 'seed')
       returning id`,
    'memory fact',
  );
  await tx`insert into nett.memory_fact_people (fact_id, person_id) values (${fact}, ${places.person})`;
  await tx`insert into nett.ai_proposals (question_id, transaction_id, source, memory_fact_id, subject_fingerprint)
           values (${ledger.question}, ${ledger.purchase}, 'memory', ${fact}, 'fixture')`;
  // A learned statement template (D-131): layout only, learned by that call.
  await tx`insert into nett.learned_formats (kind, layout_key, bank_code, template, template_schema, status,
             call_id, prompt_version)
           values ('statement', ${fakeHash()}, 'samplebank', ${tx.json({ schema: 1, header: ['date', 'narration'] })},
                   1, 'active', ${call}, 'format-1')`;
  // A bank's SMS sender the person bound to their account (D-132).
  await tx`insert into nett.sms_senders (sender, account_id) values ('SAMPLEBNK', ${places.bank})`;
  // A refusal too: the only rows their owner may delete (owner_delete_rejected), never another's.
  await tx`insert into nett.learned_formats (kind, layout_key, bank_code, template, template_schema, status,
             failure, call_id, prompt_version)
           values ('statement', ${fakeHash()}, 'samplebank', ${tx.json({ schema: 1, container: 'csv' })},
                   1, 'rejected', 'balance_chain', ${call}, 'format-1')`;
}

async function seedPlanning(ctx: Ctx, places: Awaited<ReturnType<typeof seedPlaces>>) {
  const { tx } = ctx;
  await tx`insert into nett.cash_counts (account_id, counted_minor, expected_minor, gap_minor) values (${places.cash}, 0, 0, 0)`;
  await tx`insert into nett.shared_bill_templates (name, match_pattern, my_category_account_id, shares)
           values ('Fixture phone bill', 'SAMPLE TELCO', ${await category(ctx, 'Phone & internet')},
                   ${tx.json([{ person_account_id: places.person, weight: 1 }])})`;
  await tx`insert into nett.income_profiles (account_id) values (${places.income})`;
  await tx`insert into nett.pay_cycles (starts_on, ends_on, income_minor, currency) values ('2026-11-25', '2026-12-24', 25000000, 'LKR')`;
  await tx`insert into nett.category_caps (category_account_id, cap_minor, currency) values (${await category(ctx, 'Groceries')}, 1000000, 'LKR')`;
  const holding = await firstId(
    tx<{ id: string }[]>`insert into nett.holdings (account_id, kind, name, currency, manual_value_minor)
       values (${places.investment}, 'manual_asset', 'Fixture asset', 'LKR', 100000) returning id`,
    'holding',
  );
  await tx`insert into nett.holding_prices (holding_id, price_micro, as_of, source) values (${holding}, 1000000, '2026-11-30', 'manual')`;
  await tx`insert into nett.goals (name, currency, target_mode, target_minor) values ('Fixture goal', 'LKR', 'fixed', 10000000)`;
}

/** One or more rows in every `nett` table for ctx.userId. */
export async function seedEverything(ctx: Ctx): Promise<void> {
  const places = await seedPlaces(ctx);
  const { device } = await seedAccess(ctx);
  const ledger = await seedLedger(ctx, places, device);
  await seedFeedLineage(ctx, places.bank, ledger.purchase);
  await seedPlanning(ctx, places);
  await seedAi(ctx, places, ledger);
  await ctx.tx`insert into nett.recurring_charges (series_key, merchant_key, amount_minor, currency, cadence, evidence, status)
    values (${fakeHash()}, 'SAMPLE HOSTING', 5000, 'LKR', 'monthly', ${ctx.tx.json([
      { id: crypto.randomUUID(), date: '2026-09-01' },
      { id: crypto.randomUUID(), date: '2026-10-01' },
      { id: crypto.randomUUID(), date: '2026-11-01' },
      { id: crypto.randomUUID(), date: '2026-12-01' },
    ])}, 'dismissed')`;
}

/**
 * Rows the owner cannot write themselves, written the way the server does on the system path:
 * the subscription's entitlement (docs/billing.md §3). Call after seedEverything.
 */
export async function seedSystemWritten(ownerId: string): Promise<void> {
  await writeEntitlement(
    testSql(),
    ownerId,
    {
      active: true,
      periodType: 'trial',
      store: 'app_store',
      environment: 'sandbox',
      productId: 'nett.monthly.fixture',
      expiresAt: new Date(Date.now() + 86_400_000),
      willRenew: true,
      billingIssue: false,
    },
    new Date(),
  );
}
