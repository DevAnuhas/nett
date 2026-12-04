-- App API for the iPhone app (docs/ios/ARCHITECTURE.md §4.1, §8): two new per-owner tables, their
-- policies and grants, and triggers on the new table only. One existing function is redefined at
-- the end: nett.workspace_kept_tables() also lists the two new tables, so Start over keeps them.

-- ---------------------------------------------------------------------------------------------
-- Rate limit (§4.1): per user, 120 requests and 20 writes a minute. One row per user and minute,
-- bumped with `insert … on conflict do update … returning` before the call runs (like
-- nett.ingest_rate): concurrent requests serialise on the row, so each sees a distinct count and
-- a burst cannot slip past the limit. Rows older than 10 minutes are deleted by the user's next call.
-- ---------------------------------------------------------------------------------------------
create table nett.app_rate (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  minute timestamptz not null check (minute = date_trunc('minute', minute)),
  requests integer not null default 1 check (requests > 0),
  writes integer not null default 0 check (writes >= 0 and writes <= requests),
  primary key (owner_id, minute)
);

alter table nett.app_rate enable row level security;
alter table nett.app_rate force row level security;
create policy owner_select on nett.app_rate for select to authenticated
  using (owner_id = (select auth.uid()));
create policy owner_insert on nett.app_rate for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy owner_update on nett.app_rate for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy owner_delete on nett.app_rate for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select, insert, update, delete on nett.app_rate to authenticated;
grant all on nett.app_rate to service_role;

-- ---------------------------------------------------------------------------------------------
-- APNs device tokens (§8, prepared and off): the iPhone app's push token per install. Like
-- nett.push_subscriptions: owner-only rows, at most 10 per user, and a token moves to whoever
-- registered it last (another account signed in on the same phone must not get the previous
-- owner's notifications). The demo workspace is refused by the server before it writes, as the
-- web's claim_push_subscription refuses it (packages/app-api/src/push-tokens.ts).
-- ---------------------------------------------------------------------------------------------
create table nett.apns_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  token text not null check (token ~ '^[0-9a-f]{64,200}$'),
  environment text not null check (environment in ('development', 'production')),
  -- This phone's ingest device, for the Settings row. Composite: never another owner's device.
  device_id uuid,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (owner_id, token),
  foreign key (owner_id, device_id) references nett.devices (owner_id, id) on delete set null (device_id)
);
create index apns_tokens_token_idx on nett.apns_tokens (token);

alter table nett.apns_tokens enable row level security;
alter table nett.apns_tokens force row level security;
create policy owner_select on nett.apns_tokens for select to authenticated
  using (owner_id = (select auth.uid()));
create policy owner_insert on nett.apns_tokens for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy owner_update on nett.apns_tokens for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy owner_delete on nett.apns_tokens for delete to authenticated
  using (owner_id = (select auth.uid()));
grant select, insert, update, delete on nett.apns_tokens to authenticated;
grant all on nett.apns_tokens to service_role;

-- Before a new token row (an upsert of a token the owner already has passes too): refuse an 11th
-- token. Runs as the caller, under RLS. The owner's profile row is locked first so concurrent
-- registrations cannot both pass the count (as claim_push_subscription does).
create or replace function nett.apns_tokens_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from nett.profiles p where p.owner_id = new.owner_id for update;
  if (select count(*) from nett.apns_tokens t
      where t.owner_id = new.owner_id and t.token <> new.token) >= 10 then
    raise exception 'too many push tokens' using errcode = '54000';
  end if;
  return new;
end $$;
revoke all on function nett.apns_tokens_guard() from public, anon, authenticated;
create trigger apns_tokens_guard before insert on nett.apns_tokens
  for each row execute function nett.apns_tokens_guard();

-- After a new token row: the same token of any other owner is deleted (the phone changed hands or
-- accounts). Security definer because RLS hides other owners' rows; it only ever deletes rows
-- whose token equals the row just inserted by the caller. Not callable directly by anyone.
create or replace function nett.apns_tokens_take_over() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from nett.apns_tokens t where t.token = new.token and t.owner_id <> new.owner_id;
  return null;
end $$;
revoke all on function nett.apns_tokens_take_over() from public, anon, authenticated;
create trigger apns_tokens_take_over after insert on nett.apns_tokens
  for each row execute function nett.apns_tokens_take_over();

-- Start over keeps how the owner reaches nett (20261203730000_workspace_reset.sql): the iPhone's push
-- tokens, like push_subscriptions, and the app's rate counters, like ingest_rate (a reset must not
-- reset a rate limit). packages/server/src/workspace.ts WORKSPACE_TABLES classifies them the same.
create or replace function nett.workspace_kept_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['profiles', 'devices', 'agent_tokens', 'oauth_grants', 'push_subscriptions',
               'audit_log', 'ingest_rate', 'apns_tokens', 'app_rate']::text[]
$$;
