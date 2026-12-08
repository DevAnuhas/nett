-- Bind a phone's registration to the live sign-in that made it. App API authentication runs
-- before rate counting and body parsing, so a write must check liveness again under its lock.
alter table nett.apns_tokens
  add column sign_in_session_id uuid,
  add column sign_in_started_at timestamptz,
  add constraint apns_tokens_sign_in_pair check (
    (sign_in_session_id is null) = (sign_in_started_at is null)
  );

-- Keep the highest successful ordering key, without its raw token or owner. A row removed
-- by unregister or the Auth cascade cannot admit a delayed POST from the same or an older sign-in.
create table nett.apns_registration_fences (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  sign_in_started_at timestamptz not null,
  session_hash bytea not null check (octet_length(session_hash) = 32)
);
alter table nett.apns_registration_fences enable row level security;
alter table nett.apns_registration_fences force row level security;
revoke all on nett.apns_registration_fences from public, anon, authenticated;

create function nett.apns_hash(value text) returns bytea
language sql immutable strict set search_path = '' as $$
  select sha256(convert_to(value, 'UTF8'))
$$;
revoke all on function nett.apns_hash(text) from public, anon, authenticated;

-- Auth user before profile, token and session. Hard account deletion starts with the user row.
create function nett.apns_lock_owner(p_owner uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform 1 from auth.users u where u.id = p_owner for key share;
  if not found then
    raise exception 'push token owner is missing' using errcode = '42501';
  end if;
  perform 1 from nett.profiles p where p.owner_id = p_owner and not p.is_demo for update;
  if not found then
    raise exception 'push token owner is unavailable' using errcode = '42501';
  end if;
end $$;
revoke all on function nett.apns_lock_owner(uuid) from public, anon, authenticated;

-- Private to the two write operations below. A refresh retains the same session ordering key.
create function nett.apns_lock_sign_in(p_owner uuid, p_session uuid) returns timestamptz
language plpgsql set search_path = '' as $$
declare
  started_at timestamptz;
  expires_at timestamptz;
begin
  select s.created_at, s.not_after into started_at, expires_at
  from auth.sessions s
  where s.id = p_session
    and s.user_id = p_owner
    and s.oauth_client_id is null
  for share;
  if started_at is null or expires_at <= clock_timestamp() then
    raise exception 'push token sign-in ended' using errcode = '42501';
  end if;
  return started_at;
end $$;
revoke all on function nett.apns_lock_sign_in(uuid, uuid) from public, anon, authenticated;

create or replace function nett.apns_tokens_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if caller is not null and new.owner_id is distinct from caller then
    raise exception 'push token owner does not match' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (old.owner_id, old.token) is distinct from (new.owner_id, new.token) then
    raise exception 'push token identity cannot change' using errcode = '42501';
  end if;

  -- Older binaries take the profile lock before INSERT. Keep their existing order for the
  -- unbound path during the rollout. Bound routes lock Auth first, like account deletion.
  if new.sign_in_session_id is null then
    perform 1 from nett.profiles p where p.owner_id = new.owner_id and not p.is_demo for update;
    if not found then
      raise exception 'push token owner is unavailable' using errcode = '42501';
    end if;
  else
    perform nett.apns_lock_owner(new.owner_id);
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.token, 912503));
  new.sign_in_started_at := null;
  if new.sign_in_session_id is not null then
    new.sign_in_started_at := nett.apns_lock_sign_in(new.owner_id, new.sign_in_session_id);
  end if;

  if exists (
    select 1 from nett.apns_registration_fences f where f.token_hash = nett.apns_hash(new.token)
      and (new.sign_in_session_id is null or
           (f.sign_in_started_at, f.session_hash) >
           (new.sign_in_started_at, nett.apns_hash(new.sign_in_session_id::text)) or
           ((f.sign_in_started_at, f.session_hash) =
            (new.sign_in_started_at, nett.apns_hash(new.sign_in_session_id::text)) and not exists (
              select 1 from nett.apns_tokens t where t.owner_id = new.owner_id and t.token = new.token
                and t.sign_in_session_id = new.sign_in_session_id)))
  ) then
    raise exception 'push registration was superseded' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' and (select count(*) from nett.apns_tokens t
    where t.owner_id = new.owner_id and t.token <> new.token) >= 10 then
    raise exception 'too many push tokens' using errcode = '54000';
  end if;
  return new;
end $$;
revoke all on function nett.apns_tokens_guard() from public, anon, authenticated;

create trigger apns_tokens_binding_update before update of owner_id, token, sign_in_session_id, sign_in_started_at
  on nett.apns_tokens for each row execute function nett.apns_tokens_guard();
-- Repair a legacy duplicate even when this owner already had a row and the upsert refreshed it.
create trigger apns_tokens_bound_refresh after update of sign_in_session_id on nett.apns_tokens
  for each row when (new.sign_in_session_id is not null) execute function nett.apns_tokens_take_over();

-- Legacy direct DELETE still works for unbound rows during the migration. Bound rows are removed
-- by the guarded functions or as part of Auth's foreign-key cascade.
drop policy owner_delete on nett.apns_tokens;
create policy owner_delete on nett.apns_tokens for delete to authenticated
  using (owner_id = (select auth.uid()) and sign_in_session_id is null);

-- Persist the order in the transaction that established it. Keeping it independent of the active
-- row protects unregister, hard Auth deletion, and a binding created during account deletion.
create or replace function nett.apns_tokens_take_over() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from nett.apns_tokens t where t.token = new.token and t.owner_id <> new.owner_id;
  if new.sign_in_session_id is not null then
    insert into nett.apns_registration_fences (token_hash, sign_in_started_at, session_hash)
    values (nett.apns_hash(new.token), new.sign_in_started_at, nett.apns_hash(new.sign_in_session_id::text))
    on conflict (token_hash) do update set
      sign_in_started_at = excluded.sign_in_started_at, session_hash = excluded.session_hash
    where (nett.apns_registration_fences.sign_in_started_at, nett.apns_registration_fences.session_hash) <
          (excluded.sign_in_started_at, excluded.session_hash);
  end if;
  return null;
end $$;
revoke all on function nett.apns_tokens_take_over() from public, anon, authenticated;

-- Step 1 of account deletion takes the locks before revoking access or removing push rows.
create function nett.lock_access_revocation() returns void
language sql security definer set search_path = '' as $$
  select nett.apns_lock_owner(auth.uid())
$$;
revoke all on function nett.lock_access_revocation() from public, anon;
grant execute on function nett.lock_access_revocation() to authenticated;

-- A delayed sign-out from an earlier session of the same account cannot remove a newer binding.
-- As with registration, lock the token before checking the sign-in and reading the binding.
-- A recovered cleanup only touches older bindings, so retries cannot unregister this session.
create function nett.unregister_apns_token(p_token text, p_session uuid, p_prior_only boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  started_at timestamptz;
begin
  if caller is null then
    raise exception 'push token owner is missing' using errcode = '42501';
  end if;
  perform nett.apns_lock_owner(caller);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_token, 912503));
  started_at := nett.apns_lock_sign_in(caller, p_session);
  delete from nett.apns_tokens t where t.owner_id = caller and t.token = p_token
    and (t.sign_in_session_id is null or
        (t.sign_in_started_at, nett.apns_hash(t.sign_in_session_id::text)) <
        (started_at, nett.apns_hash(p_session::text)) or
        (not p_prior_only and t.sign_in_session_id = p_session));
end $$;
revoke all on function nett.unregister_apns_token(text, uuid, boolean) from public, anon;
grant execute on function nett.unregister_apns_token(text, uuid, boolean) to authenticated;

-- Account deletion drains both sorts of binding before calling the Auth admin API. Each token is
-- locked in the same order as individual registration and removal, and keeps its revocation fence.
create function nett.revoke_owner_apns_tokens() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  next_token text;
  total integer := 0;
begin
  perform nett.apns_lock_owner(caller);
  for next_token in select t.token from nett.apns_tokens t where t.owner_id = caller order by t.token loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(next_token, 912503));
    delete from nett.apns_tokens t where t.owner_id = caller and t.token = next_token;
    if found then
      total := total + 1;
    end if;
  end loop;
  return total;
end $$;
revoke all on function nett.revoke_owner_apns_tokens() from public, anon;
grant execute on function nett.revoke_owner_apns_tokens() to authenticated;
