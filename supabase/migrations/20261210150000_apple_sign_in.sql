-- Sign in with Apple's server side (docs/sign-in-providers.md §3-5; D-185, D-186, D-197..D-200).
--
-- nett.apple_sign_in_tokens: one sealed Apple refresh token per owner and client id (the app's
-- bundle id or the web's Services ID), kept so deleting the account can revoke it (App Store
-- 5.1.1(v)). The envelope is ECIES-sealed with the functions' public key
-- (packages/server/src/auth/apple-seal.ts); only the Supabase functions can open it. System path
-- only: RLS on and forced, no policies, and no privilege for the app role (`authenticated`), so a
-- person cannot read their own row and nothing they do can write one. The only writer and reader
-- are the security-definer functions below, which the runtime role nett_app (D-021) calls on the
-- system path (packages/server/src/system.ts). Account-level, like the sign-in it came from: Start
-- over keeps it (nett.workspace_kept_tables), deleting the account cascades it, after the deletion
-- has queued it as a follow-up.
--
-- `apple_token` follow-ups (nett.deletion_followups, 20261210120000): before the auth user goes,
-- account deletion queues every kept token, subject `<owner id> <client id> <envelope>`. The owner
-- id is what the hourly job checks is gone before it revokes (D-186) and what the envelope's
-- associated data names; the client id is what the revocation's client secret must carry.
--
-- nett.key_expiries: when Nett's own signing secrets expire (today the web's Apple client secret,
-- `apple.web_client_secret`), for the admin panel's Keys page, which warns 30 and 7 days ahead
-- (D-185). Names and dates only. Written only by the renewal script, as postgres through the
-- Management API's SQL endpoint (no runtime role may), read by admins through
-- nett.admin_sign_in_snapshot().

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create table nett.apple_sign_in_tokens (
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- A bundle id or Services ID (reverse DNS); never a space, so the follow-up subject splits cleanly.
  client_id text not null check (client_id ~ '^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$'),
  -- v<n>.<kid>.<ephemeral public key>.<iv>.<ciphertext>, base64url (apple-seal.ts
  -- MAX_ENVELOPE_LENGTH: a 1024-character token seals to at most 1560). Short enough that the
  -- follow-up subject (owner id, a client id of up to 255, the envelope: 2293 bytes at most) fits
  -- deletion_followups' primary-key btree, which holds about 2704 bytes; random base64url does
  -- not compress. A longer envelope would fail to queue and leave the account undeletable.
  envelope text not null check (
    length(envelope) <= 2000
    and envelope ~ '^v[1-9][0-9]*\.[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
  ),
  created_at timestamptz not null,
  primary key (owner_id, client_id)
);
alter table nett.apple_sign_in_tokens enable row level security;
alter table nett.apple_sign_in_tokens force row level security;
revoke all on nett.apple_sign_in_tokens from public, anon, authenticated, service_role;

-- Keeps the owner's sealed token for one client id, replacing the one kept before (a new sign-in
-- with Apple issues a new refresh token; revoking any one of them ends the person's authorization).
-- Refuses an owner that does not exist (23503).
create function nett.keep_apple_token(p_owner uuid, p_client_id text, p_envelope text, p_now timestamptz)
returns void
language sql security definer set search_path = '' as $$
  insert into nett.apple_sign_in_tokens as t (owner_id, client_id, envelope, created_at)
  values (p_owner, p_client_id, p_envelope, p_now)
  on conflict (owner_id, client_id) do update
    set envelope = excluded.envelope, created_at = excluded.created_at
$$;

-- Account deletion, before the auth user goes (D-186): queues an `apple_token` follow-up for every
-- token the owner has kept, subject `<owner id> <client id> <envelope>`, and returns how many. The
-- tokens stay where they are: deleting the auth user cascades them, so a deletion that stops half
-- way leaves them for the next try. Queued again (the person deletes again), a follow-up starts over
-- (nett.queue_deletion_followup).
create function nett.queue_apple_token_followups(p_owner uuid, p_now timestamptz) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_token record;
  v_count integer := 0;
begin
  for v_token in
    select client_id, envelope from nett.apple_sign_in_tokens where owner_id = p_owner order by client_id
  loop
    perform nett.queue_deletion_followup(
      'apple_token', p_owner::text || ' ' || v_token.client_id || ' ' || v_token.envelope, p_now);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

create table nett.key_expiries (
  name text primary key check (name ~ '^[a-z][a-z0-9_]{0,30}\.[a-z][a-z0-9_]{0,62}$'),
  expires_at timestamptz not null,
  recorded_at timestamptz not null,
  constraint key_expiries_after_recording check (expires_at > recorded_at)
);
alter table nett.key_expiries enable row level security;
alter table nett.key_expiries force row level security;
revoke all on nett.key_expiries from public, anon, authenticated, service_role;

-- Records when a secret expires (the renewal script, after Supabase took the new secret). Replaces
-- the earlier record of the same name.
create function nett.record_key_expiry(p_name text, p_expires_at timestamptz, p_recorded_at timestamptz)
returns void
language sql security definer set search_path = '' as $$
  insert into nett.key_expiries as k (name, expires_at, recorded_at)
  values (p_name, p_expires_at, p_recorded_at)
  on conflict (name) do update set expires_at = excluded.expires_at, recorded_at = excluded.recorded_at
$$;

-- The admin panel's sign-in numbers, admins only, never a person:
--   keys:  every recorded expiry, soonest first, with `warning` from p_now (default now()):
--          'expired', 'within_7_days', 'within_30_days', or null;
--   apple_revocations: the Apple tokens deleted accounts left, waiting (never tried, or skipped
--          while the user still existed), retrying after a failure, and given up after 7 days
--          (exact: a queue's depth, no person in it).
create function nett.admin_sign_in_snapshot(p_now timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_result jsonb;
begin
  if not nett.is_admin() then
    raise exception 'administrator required' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'keys', coalesce((
      select jsonb_agg(jsonb_build_object(
          'name', k.name, 'expires_at', k.expires_at, 'recorded_at', k.recorded_at,
          'warning', case
            when k.expires_at <= v_now then 'expired'
            when k.expires_at <= v_now + interval '7 days' then 'within_7_days'
            when k.expires_at <= v_now + interval '30 days' then 'within_30_days'
          end)
        order by k.expires_at, k.name)
      from nett.key_expiries k), '[]'::jsonb),
    'apple_revocations', (select jsonb_build_object(
        'waiting', count(*) filter (where f.given_up_at is null and f.attempts = 0),
        'retrying', count(*) filter (where f.given_up_at is null and f.attempts > 0),
        'given_up', count(*) filter (where f.given_up_at is not null))
      from nett.deletion_followups f where f.kind = 'apple_token')
  ) into v_result;
  return v_result;
end $$;

revoke all on function nett.keep_apple_token(uuid, text, text, timestamptz),
  nett.queue_apple_token_followups(uuid, timestamptz),
  nett.record_key_expiry(text, timestamptz, timestamptz),
  nett.admin_sign_in_snapshot(timestamptz)
  from public, anon, authenticated;
grant execute on function nett.keep_apple_token(uuid, text, text, timestamptz),
  nett.queue_apple_token_followups(uuid, timestamptz)
  to nett_app, service_role;
-- Only the renewal script records an expiry, as postgres (the owner) through the Management API's SQL
-- endpoint: no runtime role may, so nothing running in production can move a warning's date.
revoke all on function nett.record_key_expiry(text, timestamptz, timestamptz) from nett_app, service_role;
grant execute on function nett.record_key_expiry(text, timestamptz, timestamptz) to postgres;
-- Admins call the snapshot as themselves (the web's admin route, through withUser), like billing's.
grant execute on function nett.admin_sign_in_snapshot(timestamptz) to authenticated, service_role;

-- Start over keeps the kept Apple tokens: they belong to the sign-in, not the workspace
-- (20261210121000_billing.sql's list, plus apple_sign_in_tokens).
create or replace function nett.workspace_kept_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['profiles', 'devices', 'agent_tokens', 'oauth_grants', 'push_subscriptions',
               'audit_log', 'ingest_rate', 'apns_tokens', 'app_rate', 'entitlements',
               'apple_sign_in_tokens']::text[]
$$;
