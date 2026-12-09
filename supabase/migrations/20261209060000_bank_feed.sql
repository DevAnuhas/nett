-- Feed lineage is owner-scoped and independent of verified statements and checkpoint views.
create table nett.bank_feed_sources (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  account_id uuid not null,
  primary key (owner_id, id),
  unique (owner_id, account_id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id) on delete cascade
);

create table nett.bank_feed_events (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_id uuid not null,
  event_key text not null check (event_key ~ '^((event|statement):[0-9a-f-]{36}|group:[0-9a-f-]{36}:(principal|fee))$'),
  facts text not null check (length(facts) between 1 and 120),
  feed_created boolean not null default false,
  booked_on date,
  transaction_id uuid,
  primary key (owner_id, source_id, event_key),
  unique (owner_id, source_id, transaction_id),
  foreign key (owner_id, source_id) references nett.bank_feed_sources (owner_id, id) on delete cascade,
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id) on delete set null (transaction_id)
);
create index bank_feed_events_transaction_idx on nett.bank_feed_events (owner_id, transaction_id);

create table nett.bank_feed_batches (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  source_id uuid not null,
  capture_id uuid not null,
  capture_hash text not null check (capture_hash ~ '^[a-f0-9]{64}$'),
  preview_fingerprint text not null check (preview_fingerprint ~ '^[a-f0-9]{64}$'),
  capability_hash text not null check (capability_hash ~ '^[a-f0-9]{64}$'),
  -- The receipt is an immutable ordered list of occurrence decisions, with no raw payload or secrets.
  receipt jsonb not null check (jsonb_typeof(receipt) = 'object'),
  applied_at timestamptz not null default now(),
  primary key (owner_id, id),
  unique (owner_id, source_id, capture_id),
  foreign key (owner_id, source_id) references nett.bank_feed_sources (owner_id, id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['bank_feed_sources', 'bank_feed_events', 'bank_feed_batches'] loop
    execute format('alter table nett.%I enable row level security', t);
    execute format('alter table nett.%I force row level security', t);
    execute format('create policy owner_read on nett.%I for select to authenticated using (owner_id = (select auth.uid()))', t);
    execute format('create policy owner_append on nett.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t);
    execute format('revoke all on nett.%I from public, anon, authenticated', t);
    execute format('grant select, insert on nett.%I to authenticated', t);
    execute format('grant all on nett.%I to service_role', t);
  end loop;
end $$;

-- Preview performs no writes, including the authentication usage timestamp.
create function nett.peek_agent_token(p_hash text)
returns table (owner_id uuid, token_id uuid, token_name text, scope nett.token_scope)
language sql stable security definer set search_path = '' as $$
  select t.owner_id, t.id, t.name, t.scope from nett.agent_tokens t
  where t.token_hash = p_hash and t.revoked_at is null and (t.expires_at is null or t.expires_at > now())
$$;
create function nett.peek_oauth_grant(p_owner uuid, p_client_id text)
returns table (grant_id uuid, client_name text, scope nett.token_scope)
language sql stable security definer set search_path = '' as $$
  select g.id, g.client_name, g.scope from nett.oauth_grants g
  where g.owner_id = p_owner and g.client_id = p_client_id and g.revoked_at is null
$$;
revoke all on function nett.peek_agent_token(text), nett.peek_oauth_grant(uuid, text) from public, anon, authenticated;
grant execute on function nett.peek_agent_token(text), nett.peek_oauth_grant(uuid, text) to nett_app, service_role;

-- Both renewed consent and revocation can reuse the row and client ID. The consent upsert
-- assigns scope even if it is unchanged. The routine usage update assigns neither column.
alter table nett.oauth_grants add column feed_generation uuid not null default gen_random_uuid();
create function nett.rotate_feed_grant_generation() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.feed_generation := gen_random_uuid();
  return new;
end $$;
revoke all on function nett.rotate_feed_grant_generation() from public, anon, authenticated;
create trigger oauth_feed_grant_generation
before update of scope, revoked_at on nett.oauth_grants
for each row execute function nett.rotate_feed_grant_generation();

-- Keep the legacy reset response stable even during a migration-first rollout. The owner
-- inventory still includes feed lineage, so reset deletes it in the same transaction.
create or replace function nett.reset_my_workspace(p_track_from date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_currency char(3);
  deleted jsonb;
begin
  if v_owner is null then
    raise exception 'nett.reset_my_workspace: no signed-in owner' using errcode = '42501';
  end if;
  select base_currency into v_currency from nett.profiles where owner_id = v_owner and not is_demo;
  if v_currency is null then
    raise exception 'nett.reset_my_workspace: not available in the demo workspace' using errcode = '42501';
  end if;
  deleted := nett.wipe_owner_rows(v_owner, nett.workspace_kept_tables());
  set constraints all immediate;
  update nett.profiles set onboarding = '{}'::jsonb, track_from = p_track_from where owner_id = v_owner;
  perform nett.bootstrap_owner(v_owner, v_currency);
  return deleted - array['bank_feed_sources', 'bank_feed_events', 'bank_feed_batches'];
end $$;
