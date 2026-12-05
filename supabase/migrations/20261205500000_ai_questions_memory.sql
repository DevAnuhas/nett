-- AI questions and memory (docs/ai.md §13, D-117, D-121): the whole schema plan in one migration,
-- so the later phases add code only. Phase B1 builds on the profile fields, the gate and spend
-- functions, and memory; the rest is schema only until its phase lands:
--   B2 (proposals): ai_proposals, ai_calls.
--   B3 (categories): transactions.classified_via (no backfill yet: every row reads 'unknown'), the
--     trusted-history index, questions.provenance / preselected_option_id, ai_decisions, ai_jobs.
--   D (admin panel): admins (nett.is_admin() exists now), ai_daily_stats.
--
-- Owner tables follow D-003: owner_id, owner-only RLS, composite (owner_id, id) foreign keys. The
-- admin and spend tables have no owner: RLS forced, no policies, no grants to authenticated; only
-- the security-definer functions at the end reach them.
--
-- Start over wipes every new owner table (nett.wipe_owner_rows takes every table with an owner_id
-- that nett.workspace_kept_tables() does not list); account deletion cascades them from auth.users.
-- packages/server/src/workspace.ts classifies them the same, and a DB test holds both to it.

-- ---------------------------------------------------------------------------------------------
-- §13.1 How each transaction was classified. Only the person's own classifications teach merchant
-- history (§3.2); 'unknown' (anything that cannot be traced) never does. Phase B3 backfills and
-- stamps it; until then every row reads 'unknown'.
-- ---------------------------------------------------------------------------------------------
create type nett.classified_via as enum (
  'answer', 'entry', 'edit', 'rule', 'template', 'history', 'ai', 'builtin', 'agent', 'unknown'
);
alter table nett.transactions add column classified_via nett.classified_via not null default 'unknown';
-- Trusted history, newest first per merchant. A rule counts only when the person made it (its
-- created_via answer or manual): phase B3's query joins the rule for that.
create index transactions_trusted_history_idx on nett.transactions (owner_id, merchant, purchase_date desc)
  where merchant is not null and classified_via in ('answer', 'entry', 'edit', 'rule', 'template');

-- ---------------------------------------------------------------------------------------------
-- §13.2 Where a question's pre-selected option came from. An option is pre-selected exactly when
-- there is a provenance (contracts-ai.ts QuestionPreselection). Option ids are short ('a', 'b', …).
-- ---------------------------------------------------------------------------------------------
create type nett.question_provenance as enum ('rule', 'confirmed', 'suggested', 'none');
alter table nett.questions
  add column provenance nett.question_provenance not null default 'none',
  add column preselected_option_id text check (char_length(preselected_option_id) between 1 and 20),
  add constraint questions_preselection_pairs check ((provenance = 'none') = (preselected_option_id is null));

-- ---------------------------------------------------------------------------------------------
-- §13.8 The switch and consent. AI is on by default; consent is the disclosure version the person
-- saw and when (@nett/core/ai-disclosure.ts), both or neither.
-- ---------------------------------------------------------------------------------------------
alter table nett.profiles
  add column ai_enabled boolean not null default true,
  add column ai_consent_version text check (char_length(ai_consent_version) between 1 and 64),
  add column ai_consent_at timestamptz,
  add constraint profiles_ai_consent_pairs check ((ai_consent_version is null) = (ai_consent_at is null));

-- ---------------------------------------------------------------------------------------------
-- §13.3 One row per model call, with no content: what it cost and how it went. Prices are config,
-- versioned; the version is kept with the cost. A log: rows are added, never changed.
-- ---------------------------------------------------------------------------------------------
create table nett.ai_calls (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('category', 'explanation')),
  model text not null check (char_length(model) between 1 and 80),
  prompt_version text not null check (char_length(prompt_version) between 1 and 40),
  price_version text not null check (char_length(price_version) between 1 and 40),
  started_at timestamptz not null,
  latency_ms integer not null check (latency_ms >= 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
  outcome text not null check (outcome in ('ok', 'timeout', 'outage', 'invalid_output')),
  error_code text check (char_length(error_code) between 1 and 80),
  unique (owner_id, id),
  constraint ai_calls_error_only_on_failure check (outcome <> 'ok' or error_code is null)
);
create index ai_calls_started_idx on nett.ai_calls (started_at);
create index ai_calls_owner_started_idx on nett.ai_calls (owner_id, started_at);

-- ---------------------------------------------------------------------------------------------
-- §13.4 Each category decision, with the thresholds and their version it was decided under, so a
-- threshold change can be measured against the decisions before it. No descriptor: it is on the
-- transaction. corrected_at: the person re-filed an auto-file, or answered other than the
-- pre-selection (the only column the owner changes).
-- ---------------------------------------------------------------------------------------------
create table nett.ai_decisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  call_id uuid,                               -- null when AI was unavailable before any call
  transaction_id uuid not null,
  question_id uuid,
  group_key text check (char_length(group_key) between 1 and 400),
  needs_owner_bps integer check (needs_owner_bps between 0 and 10000),
  business_known_bps integer check (business_known_bps between 0 and 10000),
  top_category_id uuid,
  top_category_bps integer check (top_category_bps between 0 and 10000),
  scores jsonb check (scores is null or jsonb_typeof(scores) = 'array'),   -- the top three
  thresholds jsonb not null check (jsonb_typeof(thresholds) = 'object'),
  threshold_version text not null check (char_length(threshold_version) between 1 and 40),
  outcome text not null check (outcome in ('auto_filed', 'asked', 'unavailable')),
  unavailable_reason text check (unavailable_reason in ('off', 'cap', 'outage', 'timeout')),
  corrected_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  constraint ai_decisions_unavailable_pairs check ((outcome = 'unavailable') = (unavailable_reason is not null)),
  constraint ai_decisions_scored check (
    outcome = 'unavailable' or (needs_owner_bps is not null and business_known_bps is not null)),
  foreign key (owner_id, call_id) references nett.ai_calls (owner_id, id) on delete set null (call_id),
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  foreign key (owner_id, question_id) references nett.questions (owner_id, id) on delete set null (question_id),
  foreign key (owner_id, top_category_id) references nett.accounts (owner_id, id) on delete set null (top_category_id)
);
create index ai_decisions_owner_transaction_idx on nett.ai_decisions (owner_id, transaction_id);
create index ai_decisions_created_idx on nett.ai_decisions (created_at);

-- ---------------------------------------------------------------------------------------------
-- §13.5 Category decisions queued after the write that raised the question (§3.5): claimed across
-- owners with a lease through system.ts, run as the owner. One open job per question.
-- ---------------------------------------------------------------------------------------------
create table nett.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null default 'category' check (kind in ('category')),
  question_id uuid not null,
  transaction_id uuid,
  group_key text check (char_length(group_key) between 1 and 400),
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  lease_until timestamptz,
  last_error text check (char_length(last_error) between 1 and 200),   -- a code, never content
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (owner_id, id),
  constraint ai_jobs_running_has_lease check (state <> 'running' or lease_until is not null),
  constraint ai_jobs_settled_pairs check ((state in ('done', 'failed')) = (settled_at is not null)),
  foreign key (owner_id, question_id) references nett.questions (owner_id, id) on delete cascade,
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete cascade
);
create unique index ai_jobs_open_question_uq on nett.ai_jobs (owner_id, question_id)
  where state in ('queued', 'running');
create index ai_jobs_claim_idx on nett.ai_jobs (state, created_at) where state in ('queued', 'running');

-- ---------------------------------------------------------------------------------------------
-- §13.7 What Nett remembers: the structured fact, the person's own words (never edited), the
-- merchant identity, an optional remembered split (the rule action's split shape, without its
-- type: { categoryId, myWeight, shares: [{ personId, weight }] }, ids checked at use), and where it
-- came from. One split per merchant keeps matching deterministic.
-- created_via: 'remember' (the person's Remember), 'agent' (an MCP agent's), 'seed' (demo, tests).
-- ---------------------------------------------------------------------------------------------
create table nett.memory_facts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  fact text not null check (char_length(fact) between 1 and 280),
  original_words text not null check (char_length(original_words) between 1 and 1000),
  merchant_key text check (char_length(merchant_key) between 1 and 200),
  merchant_label text check (char_length(merchant_label) between 1 and 200),
  split jsonb check (split is null or jsonb_typeof(split) = 'object'),
  source_transaction_id uuid,
  source_proposal_id uuid,
  source_date date not null,
  created_via text not null check (created_via in ('remember', 'agent', 'seed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  constraint memory_facts_merchant_pairs check ((merchant_key is null) = (merchant_label is null)),
  constraint memory_facts_split_needs_merchant check (split is null or merchant_key is not null),
  foreign key (owner_id, source_transaction_id) references nett.transactions (owner_id, id)
    on delete set null (source_transaction_id)
);
create unique index memory_facts_one_split_per_merchant_uq on nett.memory_facts (owner_id, merchant_key)
  where split is not null;
create index memory_facts_merchant_idx on nett.memory_facts (owner_id, merchant_key);

-- The people a fact is about. Composite keys to the fact and to the person's place, so a fact's
-- people can never be another owner's. That the place is a person is checked by the code that
-- links it (and by the readers, which join kind = 'person').
create table nett.memory_fact_people (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  fact_id uuid not null,
  person_id uuid not null,
  primary key (owner_id, fact_id, person_id),
  foreign key (owner_id, fact_id) references nett.memory_facts (owner_id, id) on delete cascade,
  foreign key (owner_id, person_id) references nett.accounts (owner_id, id) on delete cascade
);
create index memory_fact_people_person_idx on nett.memory_fact_people (owner_id, person_id);

-- ---------------------------------------------------------------------------------------------
-- §13.6 Proposals: what the person's words would write, kept server-side until Confirm (§6).
-- Versioned (1 at Explain, +1 per Answer); open, then confirmed, then undone. An Explain proposal
-- expires 30 minutes after its last write; a memory proposal lives while its question is open.
-- One open proposal per question and source: a new Explain replaces the open one.
-- remembered_at stays when the fact Remember made is deleted (remembered_fact_id goes null), so a
-- second Remember can tell "already remembered" from "never remembered" (§5.8).
-- ---------------------------------------------------------------------------------------------
create table nett.ai_proposals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id uuid not null,
  transaction_id uuid not null,
  source text not null check (source in ('explain', 'memory')),
  memory_fact_id uuid,
  version integer not null default 1 check (version >= 1),
  status text not null default 'open' check (status in ('open', 'confirmed', 'undone')),
  turns jsonb not null default '[]'::jsonb check (jsonb_typeof(turns) = 'array'),   -- the words and follow-up answers
  model_output jsonb,
  drafts jsonb not null default '[]'::jsonb check (jsonb_typeof(drafts) = 'array'),
  follow_up jsonb check (follow_up is null or jsonb_typeof(follow_up) = 'object'),
  remember_offer jsonb check (remember_offer is null or jsonb_typeof(remember_offer) = 'object'),
  subject_fingerprint text not null check (char_length(subject_fingerprint) between 1 and 200),
  expires_at timestamptz,
  confirm_result jsonb check (confirm_result is null or jsonb_typeof(confirm_result) = 'object'),
  before_state jsonb,
  confirmed_fingerprint jsonb,
  remembered_fact_id uuid,
  remembered_at timestamptz,
  call_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  undone_at timestamptz,
  text_cleared_at timestamptz,
  unique (owner_id, id),
  constraint ai_proposals_status_times check (
    (status = 'open' and confirmed_at is null and undone_at is null)
    or (status = 'confirmed' and confirmed_at is not null and undone_at is null)
    or (status = 'undone' and confirmed_at is not null and undone_at is not null)),
  constraint ai_proposals_explain_expires check (source <> 'explain' or expires_at is not null),
  constraint ai_proposals_memory_never_expires check (source <> 'memory' or expires_at is null),
  constraint ai_proposals_fact_only_for_memory check (source = 'memory' or memory_fact_id is null),
  constraint ai_proposals_remembered_when check (remembered_fact_id is null or remembered_at is not null),
  foreign key (owner_id, question_id) references nett.questions (owner_id, id) on delete cascade,
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  foreign key (owner_id, memory_fact_id) references nett.memory_facts (owner_id, id)
    on delete set null (memory_fact_id),
  foreign key (owner_id, remembered_fact_id) references nett.memory_facts (owner_id, id)
    on delete set null (remembered_fact_id)
);
create unique index ai_proposals_one_open_uq on nett.ai_proposals (owner_id, question_id, source)
  where status = 'open';
create index ai_proposals_expiry_idx on nett.ai_proposals (expires_at)
  where status = 'open' and expires_at is not null;
create index ai_proposals_words_to_clear_idx on nett.ai_proposals (confirmed_at)
  where confirmed_at is not null and text_cleared_at is null;
create index ai_proposals_memory_fact_idx on nett.ai_proposals (owner_id, memory_fact_id)
  where memory_fact_id is not null;

alter table nett.memory_facts add foreign key (owner_id, source_proposal_id)
  references nett.ai_proposals (owner_id, id) on delete set null (source_proposal_id);

-- ---------------------------------------------------------------------------------------------
-- Owner-only RLS on every new owner table. Grants follow what the owner may do with each:
-- ai_calls is a log (add only); of a decision only corrected_at changes; memory_fact_people links
-- are added and removed, never changed.
-- ---------------------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['ai_calls', 'ai_decisions', 'ai_jobs', 'ai_proposals', 'memory_facts',
                           'memory_fact_people'] loop
    execute format('alter table nett.%I enable row level security', t);
    execute format('alter table nett.%I force row level security', t);
    execute format('create policy owner_select on nett.%I for select to authenticated using (owner_id = (select auth.uid()))', t);
    execute format('create policy owner_insert on nett.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t);
    execute format('create policy owner_update on nett.%I for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);
    execute format('create policy owner_delete on nett.%I for delete to authenticated using (owner_id = (select auth.uid()))', t);
    execute format('grant all on nett.%I to service_role', t);
  end loop;
end $$;
grant select, insert on nett.ai_calls to authenticated;
grant select, insert on nett.ai_decisions to authenticated;
grant update (corrected_at) on nett.ai_decisions to authenticated;
grant select, insert, update on nett.ai_jobs to authenticated;
grant select, insert, update, delete on nett.ai_proposals to authenticated;
grant select, insert, update, delete on nett.memory_facts to authenticated;
grant select, insert, delete on nett.memory_fact_people to authenticated;

-- ---------------------------------------------------------------------------------------------
-- §13.9 Admin and spend: not owner-scoped. RLS forced with no policies and no grants to
-- authenticated, so no user role reaches a row; only the definer functions below do.
-- ---------------------------------------------------------------------------------------------
-- Granted only by migration or an operator script, never through the app (§11).
create table nett.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_at timestamptz not null default now()
);

-- Nett's AI switch and daily spend cap: exactly one row. Off means disabled_reason says why:
-- 'manual' (an admin) or 'cap' (the day's spend reached daily_cap_micro_usd). A cap lifts the next
-- Asia/Colombo day when cap_reenables_next_day (§11, proposed for the owner: config, default on).
-- The default cap, USD 5.00 a day, is a proposal too; the admin panel (phase D) changes it.
create table nett.ai_settings (
  id boolean primary key default true check (id),
  global_enabled boolean not null default true,
  disabled_reason text check (disabled_reason in ('manual', 'cap')),
  disabled_at timestamptz,
  daily_cap_micro_usd bigint not null default 5000000 check (daily_cap_micro_usd >= 0),
  cap_reenables_next_day boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  constraint ai_settings_off_has_reason check (global_enabled = (disabled_reason is null)),
  constraint ai_settings_reason_has_time check ((disabled_reason is null) = (disabled_at is null))
);
insert into nett.ai_settings (id) values (true);

-- What AI cost each Asia/Colombo day, across every owner (no owner: spend is Nett's, not a person's).
create table nett.ai_spend_daily (
  day date primary key,
  cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
  calls integer not null default 0 check (calls >= 0)
);

-- The AI log's rollup per day, kind, model and versions (phase D writes it). It holds no owner, so
-- the log survives account deletion. threshold_version is null for explanation calls.
create table nett.ai_daily_stats (
  id bigint generated always as identity primary key,
  day date not null,
  kind text not null check (kind in ('category', 'explanation')),
  model text not null check (char_length(model) between 1 and 80),
  prompt_version text not null check (char_length(prompt_version) between 1 and 40),
  threshold_version text check (char_length(threshold_version) between 1 and 40),
  calls integer not null default 0 check (calls >= 0),
  ok integer not null default 0 check (ok >= 0),
  timeouts integer not null default 0 check (timeouts >= 0),
  outages integer not null default 0 check (outages >= 0),
  invalid_outputs integer not null default 0 check (invalid_outputs >= 0),
  auto_filed integer not null default 0 check (auto_filed >= 0),
  asked integer not null default 0 check (asked >= 0),
  unavailable integer not null default 0 check (unavailable >= 0),
  corrected integer not null default 0 check (corrected >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
  latency_p50_ms integer check (latency_p50_ms >= 0),
  latency_p95_ms integer check (latency_p95_ms >= 0),
  constraint ai_daily_stats_key unique nulls not distinct (day, kind, model, prompt_version, threshold_version)
);

do $$
declare
  t text;
begin
  foreach t in array array['admins', 'ai_settings', 'ai_spend_daily', 'ai_daily_stats'] loop
    execute format('alter table nett.%I enable row level security', t);
    execute format('alter table nett.%I force row level security', t);
    execute format('revoke all on nett.%I from public, anon, authenticated', t);
    execute format('grant all on nett.%I to service_role', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- The functions that reach them. Each runs as its owner (security definer, search path pinned)
-- and only for a signed-in owner (auth.uid(), set by withUser), so any owner's request may ask.
-- ---------------------------------------------------------------------------------------------

-- The day AI spend is counted in: Asia/Colombo, whatever the owner's own zone (§11). Internal.
create or replace function nett.ai_spend_day(p_at timestamptz) returns date
language sql stable set search_path = '' as $$
  select (p_at at time zone 'Asia/Colombo')::date
$$;
revoke all on function nett.ai_spend_day(timestamptz) from public, anon, authenticated;

-- Nett's part of the AI gate (packages/server/src/ai/gate.ts adds the person's): null when AI may
-- run, 'off' when an admin switched it off, 'cap' when today's spend reached the cap or a cap is
-- still in force. A cap from an earlier day reads as lifted when cap_reenables_next_day, without
-- writing: the gate must work in a read-only transaction. nett.ai_record_spend writes the lift.
-- No settings row fails closed ('off').
create or replace function nett.ai_gate() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  s nett.ai_settings;
  v_today date := nett.ai_spend_day(now());
  v_spent bigint;
begin
  if auth.uid() is null then
    raise exception 'nett.ai_gate: no signed-in owner' using errcode = '42501';
  end if;
  select * into s from nett.ai_settings where id;
  if not found then
    return 'off';
  end if;
  if not s.global_enabled then
    if s.disabled_reason = 'manual' then
      return 'off';
    end if;
    if not (s.cap_reenables_next_day and nett.ai_spend_day(s.disabled_at) < v_today) then
      return 'cap';
    end if;
  end if;
  select d.cost_micro_usd into v_spent from nett.ai_spend_daily d where d.day = v_today;
  if coalesce(v_spent, 0) >= s.daily_cap_micro_usd then
    return 'cap';
  end if;
  return null;
end $$;

-- Records one model call's cost (micro-USD) after the call (§13.9): adds it to today's total in
-- one statement (concurrent calls queue on the day's row, so none is lost), lifts a cap from an
-- earlier day when configured, and switches AI off with reason 'cap' once today's total reaches
-- the cap (only the call that crosses it does; an admin's 'manual' off is left alone). The cap is
-- checked before each call and spend recorded after, so concurrent calls can overshoot by at most
-- their own cost. The admins' alert on a cap is phase D's.
create or replace function nett.ai_record_spend(p_cost_micro_usd bigint)
returns table (spent_micro_usd bigint, cap_micro_usd bigint, switched_off boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_today date := nett.ai_spend_day(now());
begin
  if auth.uid() is null then
    raise exception 'nett.ai_record_spend: no signed-in owner' using errcode = '42501';
  end if;
  if p_cost_micro_usd is null or p_cost_micro_usd < 0 or p_cost_micro_usd > 100000000 then
    raise exception 'nett.ai_record_spend: a call costs 0 to 100000000 micro-USD' using errcode = '22023';
  end if;
  insert into nett.ai_spend_daily as d (day, cost_micro_usd, calls)
  values (v_today, p_cost_micro_usd, 1)
  on conflict (day) do update set cost_micro_usd = d.cost_micro_usd + excluded.cost_micro_usd,
                                  calls = d.calls + 1
  returning d.cost_micro_usd into spent_micro_usd;
  update nett.ai_settings s
     set global_enabled = true, disabled_reason = null, disabled_at = null, updated_at = now(), updated_by = null
   where s.id and s.disabled_reason = 'cap' and s.cap_reenables_next_day
     and nett.ai_spend_day(s.disabled_at) < v_today;
  update nett.ai_settings s
     set global_enabled = false, disabled_reason = 'cap', disabled_at = now(), updated_at = now(), updated_by = null
   where s.id and s.global_enabled and spent_micro_usd >= s.daily_cap_micro_usd;
  switched_off := found;
  select s.daily_cap_micro_usd into cap_micro_usd from nett.ai_settings s where s.id;
  return next;
end $$;

-- Whether the signed-in user is an admin (§11). The admin_* functions of phase D check it.
create or replace function nett.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from nett.admins a where a.user_id = (select auth.uid()))
$$;

revoke all on function nett.ai_gate() from public, anon;
revoke all on function nett.ai_record_spend(bigint) from public, anon;
revoke all on function nett.is_admin() from public, anon;
grant execute on function nett.ai_gate() to authenticated, service_role;
grant execute on function nett.ai_record_spend(bigint) to authenticated, service_role;
grant execute on function nett.is_admin() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- The demo reset re-asserts the AI defaults too (20261203730000_workspace_reset.sql's body, plus
-- the three AI columns): a visitor's switch or consent never outlives the night.
-- ---------------------------------------------------------------------------------------------
create or replace function nett.wipe_demo_owner(p_owner uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  deleted integer;
begin
  if p_owner is null
     or not exists (select 1 from nett.profiles where owner_id = p_owner and is_demo) then
    raise exception 'nett.wipe_demo_owner: not a demo workspace' using errcode = '42501';
  end if;
  select coalesce(sum(value::integer), 0) into deleted
  from jsonb_each_text(nett.wipe_owner_rows(p_owner, array['profiles']));
  -- Run the deferred ledger checks now, inside this function: at COMMIT they would run as the
  -- caller (nett_app), which has no table privileges.
  set constraints all immediate;
  -- Fresh system places and categories, exactly as for a new user; the profile keeps is_demo.
  update nett.profiles
     set display_name = null, timezone = 'Asia/Colombo', push_threshold_major = 10000,
         digest_hour = 20, cash_check_weekday = 0, onboarding = '{}'::jsonb, track_from = null,
         ai_enabled = true, ai_consent_version = null, ai_consent_at = null
   where owner_id = p_owner;
  perform nett.bootstrap_owner(p_owner);
  return deleted;
end $$;
