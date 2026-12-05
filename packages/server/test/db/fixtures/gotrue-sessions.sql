-- Test databases only (scripts/test-db.sh, CI's test-db job), applied after the migrations.
-- GoTrue creates auth.sessions and auth.oauth_clients when it starts; the bare Postgres image the DB
-- tests run on has no GoTrue, so this gives it the columns Nett reads
-- (nett.sign_in_session_is_active, nett.client_session_is_active, D-118), shaped as GoTrue v2.199.0's.
-- On a real stack the tables already exist and this does nothing.

-- An OAuth client (GoTrue's migrations 20250731150234, 20250901200500, 20250903112500 and
-- 20260121000000): every column a row must have, so a test's insert works here and on a real stack.
do $$ begin
  create type auth.oauth_registration_type as enum ('dynamic', 'manual');
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type auth.oauth_client_type as enum ('public', 'confidential');
exception
  when duplicate_object then null;
end $$;

create table if not exists auth.oauth_clients (
  id uuid primary key,
  client_secret_hash text,
  registration_type auth.oauth_registration_type not null,
  redirect_uris text not null,
  grant_types text not null,
  client_name text,
  client_type auth.oauth_client_type not null default 'confidential',
  token_endpoint_auth_method text not null
    check (token_endpoint_auth_method in ('client_secret_basic', 'client_secret_post', 'none')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz,
  updated_at timestamptz,
  not_after timestamptz
);

-- An OAuth client's grant session names its client; a person's sign-in has none (GoTrue's
-- 20250904133000: uuid, deleted with its client). Added on its own so a test database made before
-- the column existed gets it on the next run too.
alter table auth.sessions
  add column if not exists oauth_client_id uuid references auth.oauth_clients (id) on delete cascade;

-- As the image grants auth.users: the DB tests run as postgres and set sessions and clients up directly.
grant select, insert, update, delete on auth.sessions to postgres;
grant select, insert, update, delete on auth.oauth_clients to postgres;
