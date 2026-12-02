-- Nett: initial schema. Contract pinned in docs/ARCHITECTURE.md §3. Change only via new migrations.
--
-- Principles
-- * Everything lives in schema `nett`, which is NOT exposed through the Data API (PostgREST).
--   The only access path is server code that opens a transaction, runs
--   `set local role authenticated` + `request.jwt.claims` (see packages/server/src/db.ts), so RLS
--   applies to every web, MCP, ingest and cron request alike.
-- * Every table has owner_id; RLS restricts every row to owner_id = auth.uid().
-- * Cross-table references are composite (owner_id, id) foreign keys, because FK checks bypass RLS:
--   a plain FK would let one user attach a ledger line to another user's account.
-- * Money is bigint minor units + ISO currency. Never numeric/float for amounts.
-- * Invariants enforced here, not only in code: lines of a transaction sum to zero per currency;
--   statement-backed lines are immutable; originals, checkpoints, statement rows and audit log are append-only.

create schema if not exists nett;
revoke all on schema nett from public, anon;
grant usage on schema nett to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------------------------
create type nett.account_kind as enum (
  'bank',          -- statement-backed bank account (asset)
  'credit_card',   -- statement-backed card account (liability; balance usually negative)
  'cash',          -- cash wallet (asset)
  'wallet',        -- payment wallet / pass-through, e.g. PayPal (asset)
  'investment',    -- investment holding account (asset; market value lives in holdings)
  'person',        -- receivable/payable with one person: + they owe me, - I owe them
  'income',        -- income source (balance negative = earned)
  'expense',       -- spending category (balance positive = spent)
  'equity',        -- opening balances, asset-sale gains
  'clearing'       -- system clearing: in transit, unassigned payment, unidentified, fx
);

create type nett.txn_state as enum ('estimated', 'confirmed', 'needs_review', 'void');

create type nett.txn_kind as enum (
  'purchase', 'refund', 'transfer', 'atm_withdrawal', 'cash_deposit', 'income', 'interest',
  'fee', 'tax', 'shared_bill', 'settlement', 'cash_gap', 'opening_balance', 'asset_sale',
  'investment', 'adjustment', 'other'
);

create type nett.txn_source as enum ('sms', 'statement', 'manual', 'agent', 'photo', 'system');

-- Per line, only for statement-backed accounts (bank, credit_card):
--   pending = not yet seen on a statement; cleared = matched to a statement row;
--   opening = folded into the opening balance of the first imported statement.
create type nett.clear_state as enum ('pending', 'cleared', 'opening');

create type nett.original_kind as enum ('sms', 'statement', 'photo');

create type nett.original_status as enum (
  'received',   -- stored, not processed yet
  'parsed',     -- produced a transaction or event
  'ignored',    -- recognised but carries no money (e.g. unsupported informational SMS)
  'unrouted',   -- parsed but no account matches its identifier (question raised)
  'failed'      -- parser error (kept for inspection; question/alert raised)
);

create type nett.import_status as enum ('reconciled', 'held', 'failed', 'duplicate_file');

create type nett.question_status as enum ('open', 'answered', 'dismissed', 'auto_resolved', 'superseded');

create type nett.actor_type as enum ('web', 'device', 'agent_token', 'oauth', 'system');

create type nett.token_scope as enum ('read', 'read_write');

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
create or replace function nett.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Profiles (one per auth user)
-- ---------------------------------------------------------------------------------------------
create table nett.profiles (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  base_currency char(3) not null default 'LKR' check (base_currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'Asia/Colombo',
  -- Instant push when |amount| >= threshold (major units, in the transaction's account currency).
  push_threshold_major integer not null default 10000 check (push_threshold_major >= 0),
  digest_hour smallint not null default 20 check (digest_hour between 0 and 23),
  cash_check_weekday smallint not null default 0 check (cash_check_weekday between 0 and 6), -- 0 = Sunday
  onboarding jsonb not null default '{}'::jsonb,  -- {accounts_done, shortcut_done, first_import_done, agent_done, dismissed}
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_touch before update on nett.profiles for each row execute function nett.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Places (accounts in the double-entry sense)
-- ---------------------------------------------------------------------------------------------
create table nett.accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind nett.account_kind not null,
  name text not null check (length(name) between 1 and 80),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  bank_code text,                    -- parser plug-in id, e.g. 'combank', 'sampath' (bank/credit_card only)
  number_masked text,                -- display only, e.g. '•••• 0001'
  system_role text,                  -- well-known system places, see ARCHITECTURE.md §3.2
  is_spendable boolean not null default false,  -- counts toward Safe to spend
  icon text,
  color text,
  sort_order integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  constraint accounts_currency_required
    check (kind not in ('bank', 'credit_card', 'cash', 'wallet', 'investment') or currency is not null),
  constraint accounts_bank_code_only_for_statement_accounts
    check (bank_code is null or kind in ('bank', 'credit_card'))
);
create unique index accounts_system_role_uq on nett.accounts (owner_id, system_role) where system_role is not null;
create index accounts_owner_kind_idx on nett.accounts (owner_id, kind) where archived_at is null;
create trigger accounts_touch before update on nett.accounts for each row execute function nett.touch_updated_at();

-- Identifiers used to route SMS/statements/transfers to a place.
create table nett.account_aliases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,
  kind text not null check (kind in ('card_last4', 'account_number', 'account_suffix', 'payee_pattern')),
  value text not null check (length(value) between 1 and 80),
  created_at timestamptz not null default now(),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete cascade,
  unique (owner_id, kind, value)
);

-- ---------------------------------------------------------------------------------------------
-- Projects (tag that keeps spending out of personal Safe to spend)
-- ---------------------------------------------------------------------------------------------
create table nett.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  budget_minor bigint check (budget_minor is null or budget_minor >= 0),
  currency char(3) not null default 'LKR',
  status text not null default 'active' check (status in ('active', 'done', 'archived')),
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Originals (the inbox): untouched SMS text, statement files, photos. Append-only.
-- ---------------------------------------------------------------------------------------------
create table nett.devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  token_hash text not null unique,   -- hex sha256 of the full token; token shown once at creation
  token_prefix text not null,        -- first 12 chars, for display
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  unique (owner_id, id)
);

create table nett.agent_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  scope nett.token_scope not null,
  token_hash text not null unique,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  unique (owner_id, id)
);

-- Grants given to third-party MCP clients through Nett's OAuth consent page.
create table nett.oauth_grants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id text not null,
  client_name text,
  scope nett.token_scope not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  unique (owner_id, client_id)
);

create table nett.originals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind nett.original_kind not null,
  fingerprint text not null,          -- see ARCHITECTURE.md §5.1; same original is never counted twice
  sender text,                        -- SMS sender id
  body text,                          -- SMS text (OTPs are dropped before this table, never stored)
  received_at timestamptz not null,
  storage_path text,                  -- statement file / photo in bucket 'originals'
  file_name text,
  mime_type text,
  byte_size integer,
  via text not null check (via in ('shortcut', 'web', 'mcp', 'seed', 'test')),
  device_id uuid,
  status nett.original_status not null default 'received',
  parse jsonb not null default '{}'::jsonb,   -- {parser, version, result, error}
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, fingerprint),
  foreign key (owner_id, device_id) references nett.devices (owner_id, id),
  check ((kind = 'sms') = (body is not null)),
  check (kind = 'sms' or storage_path is not null)
);
create index originals_owner_created_idx on nett.originals (owner_id, created_at desc);
create index originals_device_created_idx on nett.originals (device_id, created_at desc) where device_id is not null;

-- Only status/parse may change after insert.
create or replace function nett.originals_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if new.kind is distinct from old.kind or new.fingerprint is distinct from old.fingerprint
     or new.sender is distinct from old.sender or new.body is distinct from old.body
     or new.received_at is distinct from old.received_at or new.storage_path is distinct from old.storage_path
     or new.owner_id is distinct from old.owner_id then
    raise exception 'originals are immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger originals_guard before update on nett.originals for each row execute function nett.originals_guard();

-- ---------------------------------------------------------------------------------------------
-- Rules (pattern -> category/split/person/tag), created mostly from answered questions
-- ---------------------------------------------------------------------------------------------
create table nett.rules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid,                                -- null = any account
  match_field text not null check (match_field in ('description', 'merchant')),
  match_op text not null check (match_op in ('contains', 'starts_with', 'equals')),
  pattern text not null check (length(pattern) between 2 and 120),  -- normalised upper-case
  direction text not null default 'any' check (direction in ('debit', 'credit', 'any')),
  amount_min_minor bigint,
  amount_max_minor bigint,
  action jsonb not null,                          -- RuleAction, see packages/core/src/types.ts
  source_question_id uuid,
  created_via text not null check (created_via in ('answer', 'manual', 'agent', 'seed')),
  hit_count integer not null default 0,
  last_hit_at timestamptz,
  active boolean not null default true,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete cascade
);
create index rules_owner_active_idx on nett.rules (owner_id) where active;

-- ---------------------------------------------------------------------------------------------
-- Transactions and ledger lines
-- ---------------------------------------------------------------------------------------------
create table nett.transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind nett.txn_kind not null,
  state nett.txn_state not null,
  source nett.txn_source not null,
  purchase_date date not null,          -- when it happened (SMS / effective date / user)
  posted_date date,                     -- when the bank posted it (statement transaction date)
  occurred_at timestamptz,              -- precise time when known (SMS)
  description text not null check (length(description) between 1 and 200),
  merchant text,                        -- normalised merchant key (upper-case, no city/country/terminal)
  confidence smallint not null default 100 check (confidence between 0 and 100),
  project_id uuid,
  rule_id uuid,                         -- rule that filed it (for undo)
  original_amount_minor bigint,         -- foreign-currency estimate: amount as the SMS stated it
  original_currency char(3),
  fx_rate_ppm bigint check (fx_rate_ppm is null or fx_rate_ppm > 0),  -- account-ccy per 1 original-ccy, x 1e6
  review_reason text,                   -- why state = needs_review (machine code, see ARCHITECTURE.md §4.4)
  void_reason text,                     -- why state = void
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, project_id) references nett.projects (owner_id, id) on delete set null (project_id),
  foreign key (owner_id, rule_id) references nett.rules (owner_id, id) on delete set null (rule_id),
  check ((original_amount_minor is null) = (original_currency is null)),
  check (state <> 'void' or void_reason is not null)
);
create index transactions_owner_date_idx on nett.transactions (owner_id, purchase_date desc, created_at desc);
create index transactions_owner_state_idx on nett.transactions (owner_id, state) where state in ('estimated', 'needs_review');
create index transactions_owner_project_idx on nett.transactions (owner_id, project_id) where project_id is not null;
create index transactions_rule_idx on nett.transactions (rule_id) where rule_id is not null;
create trigger transactions_touch before update on nett.transactions for each row execute function nett.touch_updated_at();

create table nett.statement_imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  original_id uuid not null,
  account_id uuid,                       -- null when the file could not be routed to an account
  bank_code text not null,
  format text not null,                  -- e.g. 'combank-csv-v1', 'sampath-xlsx-v1'
  currency char(3),
  period_start date,
  period_end date,
  opening_minor bigint,
  closing_minor bigint,
  row_count integer not null default 0,
  status nett.import_status not null,
  self_check jsonb not null default '{}'::jsonb,   -- SelfCheckResult
  ledger_closing_minor bigint,                     -- ledger's verified balance at period_end after applying
  difference_minor bigint,                         -- closing_minor - ledger_closing_minor (0 when reconciled)
  held_reason jsonb,                               -- HeldReason, see ARCHITECTURE.md §5.2
  summary jsonb not null default '{}'::jsonb,      -- ImportSummary counts
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, original_id) references nett.originals (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id)
);
create index statement_imports_owner_idx on nett.statement_imports (owner_id, created_at desc);

-- Rows of imports that reconciled (held imports keep rows only in summary/held_reason). Append-only.
create table nett.statement_rows (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  import_id uuid not null,
  account_id uuid not null,
  seq integer not null,                  -- 0-based position in the file
  txn_date date not null,
  value_date date,
  description text not null,
  amount_minor bigint not null,          -- signed: + money in, - money out
  balance_minor bigint,                  -- running balance printed on the statement
  fingerprint text not null,             -- ARCHITECTURE.md §5.1; overlapping statements never double count
  outcome text not null check (outcome in ('matched', 'created', 'paired', 'joined')),
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (account_id, fingerprint),
  foreign key (owner_id, import_id) references nett.statement_imports (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id)
);

create table nett.ledger_lines (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  account_id uuid not null,
  amount_minor bigint not null check (amount_minor <> 0),  -- + debit (into the place), - credit (out of it)
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  memo text,
  position smallint not null default 0,
  clear_state nett.clear_state,          -- required on bank/credit_card lines, null elsewhere (trigger)
  cleared_on date,                        -- statement transaction date (cleared) or period_start - 1 (opening)
  statement_row_id uuid unique,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, statement_row_id) references nett.statement_rows (owner_id, id),
  check ((clear_state = 'cleared') = (statement_row_id is not null)),
  check (clear_state is null or clear_state = 'pending' or cleared_on is not null)
);
create index ledger_lines_account_idx on nett.ledger_lines (account_id);
create index ledger_lines_txn_idx on nett.ledger_lines (transaction_id);
create index ledger_lines_pending_idx on nett.ledger_lines (account_id, amount_minor) where clear_state = 'pending';

-- Line shape: currency of asset places must match the place; clear_state only on statement-backed places.
create or replace function nett.ledger_lines_shape() returns trigger
language plpgsql set search_path = '' as $$
declare
  acc record;
begin
  select kind, currency into acc from nett.accounts where id = new.account_id;
  if acc.kind in ('bank', 'credit_card', 'cash', 'wallet', 'investment') and new.currency <> acc.currency then
    raise exception 'line currency % does not match account currency %', new.currency, acc.currency
      using errcode = '23514';
  end if;
  if acc.kind in ('bank', 'credit_card') then
    new.clear_state := coalesce(new.clear_state, 'pending');
  elsif new.clear_state is not null then
    raise exception 'clear_state is only valid on bank/credit_card lines' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger ledger_lines_shape before insert or update on nett.ledger_lines
  for each row execute function nett.ledger_lines_shape();

-- Statement-backed lines are the bank's truth: amount, place, currency, row and date never change,
-- and they are never deleted.
create or replace function nett.ledger_lines_statement_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Guards bind application code (which always runs as `authenticated`). Admin maintenance and
  -- account-deletion cascades run as the table owner and are allowed through.
  if current_user <> 'authenticated' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.statement_row_id is not null then
      raise exception 'statement-backed lines cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  if old.statement_row_id is not null and (
       new.amount_minor is distinct from old.amount_minor or new.account_id is distinct from old.account_id
       or new.currency is distinct from old.currency or new.statement_row_id is distinct from old.statement_row_id
       or new.cleared_on is distinct from old.cleared_on or new.clear_state is distinct from old.clear_state
       or new.transaction_id is distinct from old.transaction_id) then
    raise exception 'statement-backed lines are immutable' using errcode = '42501';
  end if;
  if old.clear_state = 'opening' and new.clear_state is distinct from old.clear_state then
    raise exception 'opening lines are immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger ledger_lines_statement_guard before update or delete on nett.ledger_lines
  for each row execute function nett.ledger_lines_statement_guard();

-- Lines of every transaction sum to zero per currency, and every transaction has >= 2 lines.
-- Deferred: checked at commit, so a use-case can insert/replace lines in any order.
create or replace function nett.assert_txn_balanced(t uuid) returns void
language plpgsql set search_path = '' as $$
declare
  bad record;
  n integer;
begin
  if t is null or not exists (select 1 from nett.transactions where id = t) then
    return;  -- transaction deleted in the same commit
  end if;
  select currency, sum(amount_minor) as s into bad
    from nett.ledger_lines where transaction_id = t
    group by currency having sum(amount_minor) <> 0 limit 1;
  if found then
    raise exception 'transaction % does not balance in %: off by %', t, bad.currency, bad.s
      using errcode = '23514';
  end if;
  select count(*) into n from nett.ledger_lines where transaction_id = t;
  if n < 2 then
    raise exception 'transaction % has % line(s); at least 2 required', t, n using errcode = '23514';
  end if;
end $$;

create or replace function nett.ledger_lines_balanced_trg() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform nett.assert_txn_balanced(new.transaction_id);
  elsif tg_op = 'UPDATE' then
    perform nett.assert_txn_balanced(new.transaction_id);
    if old.transaction_id is distinct from new.transaction_id then
      perform nett.assert_txn_balanced(old.transaction_id);
    end if;
  else
    perform nett.assert_txn_balanced(old.transaction_id);
  end if;
  return null;
end $$;

create or replace function nett.transactions_balanced_trg() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform nett.assert_txn_balanced(new.id);
  return null;
end $$;

create constraint trigger ledger_lines_balanced after insert or update or delete on nett.ledger_lines
  deferrable initially deferred for each row execute function nett.ledger_lines_balanced_trg();
create constraint trigger transactions_balanced after insert on nett.transactions
  deferrable initially deferred for each row execute function nett.transactions_balanced_trg();

-- A transaction backed by a statement row cannot be voided or deleted.
create or replace function nett.transactions_statement_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if exists (select 1 from nett.ledger_lines where transaction_id = old.id and statement_row_id is not null) then
    if tg_op = 'DELETE' then
      raise exception 'statement-backed transactions cannot be deleted' using errcode = '42501';
    elsif new.state = 'void' and old.state <> 'void' then
      raise exception 'statement-backed transactions cannot be voided' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;
create trigger transactions_statement_guard before update of state or delete on nett.transactions
  for each row execute function nett.transactions_statement_guard();

-- Which originals / statement rows back which transaction.
create table nett.evidence (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  original_id uuid,
  statement_row_id uuid,
  role text not null check (role in ('sms', 'statement_row', 'receipt', 'manual', 'agent')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  foreign key (owner_id, original_id) references nett.originals (owner_id, id),
  foreign key (owner_id, statement_row_id) references nett.statement_rows (owner_id, id),
  check (original_id is not null or statement_row_id is not null or role in ('manual', 'agent'))
);
create index evidence_txn_idx on nett.evidence (transaction_id);
create unique index evidence_original_uq on nett.evidence (transaction_id, original_id) where original_id is not null;
create unique index evidence_row_uq on nett.evidence (statement_row_id) where statement_row_id is not null;

create table nett.transaction_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  from_transaction_id uuid not null,
  to_transaction_id uuid not null,
  kind text not null check (kind in ('refund_of', 'fee_of', 'settles', 'duplicate_of')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, from_transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  foreign key (owner_id, to_transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  unique (from_transaction_id, to_transaction_id, kind),
  check (from_transaction_id <> to_transaction_id)
);

-- Non-money SMS events: declines and cancellations.
create table nett.sms_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  original_id uuid not null,
  kind text not null check (kind in ('declined', 'cancelled')),
  account_id uuid,
  merchant text,
  amount_minor bigint,
  currency char(3),
  occurred_at timestamptz,
  linked_transaction_id uuid,           -- declined: the retry that went through; cancelled: the voided auth
  resolution text not null default 'none' check (resolution in ('none', 'linked', 'voided', 'question')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, original_id) references nett.originals (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, linked_transaction_id) references nett.transactions (owner_id, id) on delete set null (linked_transaction_id)
);
create index sms_events_owner_idx on nett.sms_events (owner_id, created_at desc);

-- "Verified to the cent up to <as_of>". Append-only.
create table nett.checkpoints (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,
  as_of date not null,
  balance_minor bigint not null,
  currency char(3) not null,
  import_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, import_id) references nett.statement_imports (owner_id, id),
  unique (account_id, as_of)
);

-- Learned and default FX rates (account currency per 1 unit of original currency, x 1e6).
create table nett.fx_rates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid,
  from_currency char(3) not null,
  to_currency char(3) not null,
  rate_ppm bigint not null check (rate_ppm > 0),
  source text not null check (source in ('statement', 'manual', 'default')),
  observed_on date not null,
  created_at timestamptz not null default now(),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete cascade
);
create index fx_rates_lookup_idx on nett.fx_rates (owner_id, from_currency, to_currency, observed_on desc);

-- Folded-fee patterns per bank (e.g. Sampath ATM 5,030.00 = 5,000.00 cash + 30.00 fee).
create table nett.fee_patterns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  bank_code text not null,
  kind text not null check (kind in ('atm_folded')),
  remainder_minor bigint not null check (remainder_minor > 0),   -- amount mod dispense unit
  decision text not null check (decision in ('split_fee', 'no_fee')),
  source_question_id uuid,
  created_at timestamptz not null default now(),
  unique (owner_id, bank_code, kind, remainder_minor)
);

-- ---------------------------------------------------------------------------------------------
-- Questions (the asking loop)
-- ---------------------------------------------------------------------------------------------
create table nett.questions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null,                    -- QuestionKind, ARCHITECTURE.md §6
  status nett.question_status not null default 'open',
  prompt text not null,
  detail text,
  options jsonb not null,                -- QuestionOption[] (2-4 + 'something_else'), best guess first
  best_option_id text,
  transaction_id uuid,
  context jsonb not null default '{}'::jsonb,
  amount_minor bigint,
  currency char(3),
  urgent boolean not null default false, -- instant push (over threshold or doesn't add up)
  dedupe_key text,                       -- one open question per subject
  answer jsonb,                          -- {option_id} | {custom: ...}
  answered_at timestamptz,
  answered_via nett.actor_type,
  created_rule_id uuid,
  notified_at timestamptz,
  digested_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete cascade,
  foreign key (owner_id, created_rule_id) references nett.rules (owner_id, id) on delete set null (created_rule_id)
);
create index questions_owner_open_idx on nett.questions (owner_id, created_at) where status = 'open';
create unique index questions_dedupe_uq on nett.questions (owner_id, dedupe_key) where status = 'open' and dedupe_key is not null;

alter table nett.rules add foreign key (owner_id, source_question_id)
  references nett.questions (owner_id, id) on delete set null (source_question_id);

-- ---------------------------------------------------------------------------------------------
-- Cash, people, shared bills
-- ---------------------------------------------------------------------------------------------
create table nett.cash_counts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,
  counted_minor bigint not null check (counted_minor >= 0),
  expected_minor bigint not null,
  gap_minor bigint not null,             -- expected - counted (positive = untracked spending)
  transaction_id uuid,
  counted_at timestamptz not null default now(),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete set null (transaction_id)
);

create table nett.shared_bill_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  match_pattern text not null check (length(match_pattern) between 2 and 120),  -- normalised upper-case, 'contains'
  account_id uuid,                       -- null = any paying account
  my_category_account_id uuid not null,
  my_weight integer not null default 1 check (my_weight >= 0),
  shares jsonb not null,                 -- [{person_account_id, weight}] weights are positive integers
  active boolean not null default true,
  hit_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, my_category_account_id) references nett.accounts (owner_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Plan: payday cycles, savings, caps, income profiles, goals, holdings
-- ---------------------------------------------------------------------------------------------
create table nett.plan_settings (
  owner_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  savings_mode text not null default 'none' check (savings_mode in ('none', 'fixed', 'percent')),
  savings_value bigint not null default 0 check (savings_value >= 0),  -- minor units (fixed) or basis points (percent)
  savings_from_account_id uuid,
  savings_to_account_id uuid,
  reserved_minor bigint not null default 0 check (reserved_minor >= 0),  -- fixed commitments held back each cycle
  default_cycle_days smallint not null default 30 check (default_cycle_days between 7 and 45),
  updated_at timestamptz not null default now(),
  foreign key (owner_id, savings_from_account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, savings_to_account_id) references nett.accounts (owner_id, id)
);

create table nett.income_profiles (
  account_id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  is_salary boolean not null default true,
  payer_pattern text,                    -- normalised upper-case 'contains' pattern on credit descriptions
  expected_minor bigint,
  expected_day smallint check (expected_day between 1 and 31),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete cascade
);

create table nett.pay_cycles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  income_transaction_id uuid,
  income_minor bigint not null,
  currency char(3) not null,
  savings_proposed_minor bigint not null default 0,
  savings_status text not null default 'none' check (savings_status in ('none', 'proposed', 'confirmed', 'skipped')),
  savings_transaction_id uuid,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, income_transaction_id) references nett.transactions (owner_id, id) on delete set null (income_transaction_id),
  foreign key (owner_id, savings_transaction_id) references nett.transactions (owner_id, id) on delete set null (savings_transaction_id),
  check (ends_on >= starts_on)
);
create index pay_cycles_owner_idx on nett.pay_cycles (owner_id, starts_on desc);

create table nett.category_caps (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_account_id uuid not null,
  cap_minor bigint not null check (cap_minor > 0),
  currency char(3) not null,
  unique (owner_id, category_account_id),
  foreign key (owner_id, category_account_id) references nett.accounts (owner_id, id) on delete cascade
);

create table nett.holdings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,              -- investment place the money moved into
  kind text not null check (kind in ('mmf', 'fixed_deposit', 'manual_asset')),
  name text not null,
  currency char(3) not null,
  units_micro bigint,                    -- mmf: units x 1e6
  principal_minor bigint,                -- fixed_deposit
  rate_bps integer,                      -- fixed_deposit annual rate, basis points
  start_date date,
  maturity_date date,
  reminder_days integer default 7,
  manual_value_minor bigint,             -- manual_asset
  valued_on date,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  check (kind <> 'mmf' or units_micro is not null),
  check (kind <> 'fixed_deposit' or (principal_minor is not null and rate_bps is not null and start_date is not null and maturity_date is not null)),
  check (kind <> 'manual_asset' or manual_value_minor is not null)
);

create table nett.holding_prices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  holding_id uuid not null,
  price_micro bigint not null check (price_micro > 0),   -- price per unit in major units x 1e6
  as_of date not null,
  source text not null check (source in ('manual', 'agent', 'fetched')),
  created_at timestamptz not null default now(),
  foreign key (owner_id, holding_id) references nett.holdings (owner_id, id) on delete cascade,
  unique (holding_id, as_of)
);

create table nett.goals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  currency char(3) not null,
  target_mode text not null check (target_mode in ('fixed', 'per_unit')),
  target_minor bigint,                   -- fixed
  unit_label text,                       -- per_unit, e.g. 'perch', 'sq ft'
  unit_price_minor bigint,               -- per_unit, moves over time
  quantity_milli bigint,                 -- per_unit quantity x 1000
  deposit_bps integer check (deposit_bps is null or deposit_bps between 1 and 10000),  -- save only this share
  funding_account_ids uuid[] not null default '{}',
  funding_holding_ids uuid[] not null default '{}',
  target_date date,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  check (target_mode <> 'fixed' or target_minor is not null),
  check (target_mode <> 'per_unit' or (unit_price_minor is not null and quantity_milli is not null))
);
create trigger goals_touch before update on nett.goals for each row execute function nett.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Notifications, push, audit
-- ---------------------------------------------------------------------------------------------
create table nett.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0
);

create table nett.notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('question', 'digest', 'cash_check', 'payday', 'fd_maturity', 'import', 'alert')),
  title text not null,
  body text not null,
  url text not null default '/',
  dedupe_key text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error text
);
create index notifications_unsent_idx on nett.notifications (created_at) where sent_at is null;
create unique index notifications_dedupe_uq on nett.notifications (owner_id, dedupe_key) where dedupe_key is not null;

create table nett.audit_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  actor_type nett.actor_type not null,
  actor_id text,                         -- device id / agent token id / oauth client id / session id
  actor_label text,                      -- device name / token name / client name
  action text not null,                  -- e.g. 'mcp.get_balances', 'ingest.sms', 'web.answer_question'
  target_type text,
  target_id text,
  outcome text not null check (outcome in ('ok', 'denied', 'error')),
  detail jsonb not null default '{}'::jsonb   -- never secrets, never SMS bodies
);
create index audit_log_owner_at_idx on nett.audit_log (owner_id, at desc);

-- ---------------------------------------------------------------------------------------------
-- Balances (security_invoker: RLS of the caller applies)
-- ---------------------------------------------------------------------------------------------
create view nett.account_balances with (security_invoker = true) as
select
  a.owner_id,
  a.id as account_id,
  l.currency,
  sum(l.amount_minor)::bigint as balance_minor,
  sum(l.amount_minor) filter (where l.clear_state in ('cleared', 'opening'))::bigint as cleared_minor,
  count(*) filter (where l.clear_state = 'pending')::integer as pending_count
from nett.accounts a
join nett.ledger_lines l on l.account_id = a.id
join nett.transactions t on t.id = l.transaction_id and t.state <> 'void'
group by a.owner_id, a.id, l.currency;

create view nett.latest_checkpoints with (security_invoker = true) as
select distinct on (account_id) owner_id, account_id, as_of, balance_minor, currency, import_id, created_at
from nett.checkpoints
order by account_id, as_of desc;

-- ---------------------------------------------------------------------------------------------
-- New user bootstrap: profile + system places + default categories
-- ---------------------------------------------------------------------------------------------
create or replace function nett.bootstrap_owner(p_owner uuid, p_currency char(3) default 'LKR') returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into nett.profiles (owner_id, base_currency) values (p_owner, p_currency) on conflict do nothing;
  insert into nett.plan_settings (owner_id) values (p_owner) on conflict do nothing;

  insert into nett.accounts (owner_id, kind, name, currency, system_role, is_spendable, sort_order) values
    (p_owner, 'cash',     'Cash',                    p_currency, 'cash_wallet',        true, 10),
    (p_owner, 'equity',   'Opening balances',        null,       'opening_balances',   false, 900),
    (p_owner, 'equity',   'Asset sales',             null,       'asset_sales',        false, 901),
    (p_owner, 'clearing', 'In transit',              null,       'in_transit',         false, 910),
    (p_owner, 'clearing', 'Unassigned payment',      null,       'unassigned_payment', false, 911),
    (p_owner, 'clearing', 'Unidentified money',      null,       'unidentified',       false, 912),
    (p_owner, 'clearing', 'Currency exchange',       null,       'fx_clearing',        false, 913),
    (p_owner, 'expense',  'Uncategorised',           null,       'uncategorised',      false, 500),
    (p_owner, 'expense',  'Bank fees',               null,       'bank_fees',          false, 501),
    (p_owner, 'expense',  'Tax',                     null,       'tax',                false, 502),
    (p_owner, 'expense',  'Cash, untracked',         null,       'cash_untracked',     false, 503),
    (p_owner, 'income',   'Interest',                null,       'interest',           false, 600),
    (p_owner, 'income',   'Other income',            null,       'other_income',       false, 601)
  on conflict do nothing;

  insert into nett.accounts (owner_id, kind, name, sort_order, icon)
  select p_owner, 'expense', c.name, c.ord, c.icon
  from (values
    ('Groceries', 100, 'basket'), ('Eating out', 101, 'utensils'), ('Transport', 102, 'car'),
    ('Utilities', 103, 'plug'), ('Rent', 104, 'home'), ('Phone & internet', 105, 'wifi'),
    ('Shopping', 106, 'bag'), ('Health', 107, 'heart'), ('Subscriptions', 108, 'repeat'),
    ('Entertainment', 109, 'ticket'), ('Travel', 110, 'plane'), ('Education', 111, 'book'),
    ('Gifts & giving', 112, 'gift'), ('Personal care', 113, 'sparkles'), ('Household', 114, 'sofa')
  ) as c(name, ord, icon)
  where not exists (
    select 1 from nett.accounts x where x.owner_id = p_owner and x.kind = 'expense' and x.name = c.name
  );
end $$;
revoke all on function nett.bootstrap_owner(uuid, char) from public, anon, authenticated;

create or replace function nett.on_auth_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform nett.bootstrap_owner(new.id);
  return new;
end $$;
create trigger nett_on_auth_user_created after insert on auth.users
  for each row execute function nett.on_auth_user_created();

-- ---------------------------------------------------------------------------------------------
-- Token resolution (called by server code before it knows the owner). Not callable by clients.
-- ---------------------------------------------------------------------------------------------
create or replace function nett.resolve_device_token(p_hash text)
returns table (owner_id uuid, device_id uuid, device_name text, recent_count integer)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  update nett.devices d set last_used_at = now()
  where d.token_hash = p_hash and d.revoked_at is null
  returning d.owner_id, d.id, d.name,
    (select count(*)::integer from nett.originals o
      where o.device_id = d.id and o.created_at > now() - interval '1 minute');
end $$;

create or replace function nett.resolve_agent_token(p_hash text)
returns table (owner_id uuid, token_id uuid, token_name text, scope nett.token_scope)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  update nett.agent_tokens t set last_used_at = now()
  where t.token_hash = p_hash and t.revoked_at is null and (t.expires_at is null or t.expires_at > now())
  returning t.owner_id, t.id, t.name, t.scope;
end $$;

revoke all on function nett.resolve_device_token(text) from public, anon, authenticated;
revoke all on function nett.resolve_agent_token(text) from public, anon, authenticated;
grant execute on function nett.resolve_device_token(text) to service_role;
grant execute on function nett.resolve_agent_token(text) to service_role;

-- ---------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'accounts', 'account_aliases', 'projects', 'devices', 'agent_tokens', 'oauth_grants',
    'originals', 'rules', 'transactions', 'statement_imports', 'statement_rows', 'ledger_lines',
    'evidence', 'transaction_links', 'sms_events', 'checkpoints', 'fx_rates', 'fee_patterns',
    'questions', 'cash_counts', 'shared_bill_templates', 'plan_settings', 'income_profiles',
    'pay_cycles', 'category_caps', 'holdings', 'holding_prices', 'goals', 'push_subscriptions',
    'notifications', 'audit_log'
  ] loop
    execute format('alter table nett.%I enable row level security', t);
    execute format('alter table nett.%I force row level security', t);
    execute format('create policy owner_select on nett.%I for select to authenticated using (owner_id = (select auth.uid()))', t);
    execute format('create policy owner_insert on nett.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t);
    execute format('grant select, insert on nett.%I to authenticated', t);
  end loop;

  -- Mutable tables: update + delete for the owner.
  foreach t in array array[
    'profiles', 'accounts', 'account_aliases', 'projects', 'devices', 'agent_tokens', 'oauth_grants',
    'rules', 'transactions', 'ledger_lines', 'evidence', 'transaction_links', 'sms_events', 'fx_rates',
    'fee_patterns', 'questions', 'cash_counts', 'shared_bill_templates', 'plan_settings',
    'income_profiles', 'pay_cycles', 'category_caps', 'holdings', 'holding_prices', 'goals',
    'push_subscriptions', 'notifications'
  ] loop
    execute format('create policy owner_update on nett.%I for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);
    execute format('create policy owner_delete on nett.%I for delete to authenticated using (owner_id = (select auth.uid()))', t);
    execute format('grant update, delete on nett.%I to authenticated', t);
  end loop;

  -- originals: status/parse may be updated (trigger guards the rest); never deleted.
  create policy owner_update on nett.originals for update to authenticated
    using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
  grant update (status, parse) on nett.originals to authenticated;
  -- statement_imports: append-only except nothing; checkpoints, statement_rows, audit_log: append-only.
end $$;

grant select on nett.account_balances, nett.latest_checkpoints to authenticated;
grant usage on all sequences in schema nett to authenticated;

-- Server code (postgres role) and service_role may read everything for jobs; clients never reach this schema.
grant usage on schema nett to service_role;
grant all on all tables in schema nett to service_role;

-- ---------------------------------------------------------------------------------------------
-- Storage: private bucket for originals. No storage policies: only server code (service role)
-- reads/writes; the web app gets short-lived signed URLs after an RLS-checked lookup.
-- ---------------------------------------------------------------------------------------------
-- Guarded so a database-only stack (CI: supabase/postgres without storage-api) still migrates.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('originals', 'originals', false, 10485760, array[
      'text/csv', 'text/plain', 'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'
    ])
    on conflict (id) do nothing;
  end if;
end $$;
