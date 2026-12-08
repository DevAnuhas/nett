-- Claim one attempt on the explicitly opted-in binding before any network I/O.
-- Start over keeps the audit log. A new binding needs a new operator selection.
create unique index audit_log_apns_canary_once_idx on nett.audit_log (owner_id, target_id)
  where action = 'system.apns_canary_claim';

-- Order is identical to unregister: Auth user, profile, token, then sign-in.
create function nett.lock_apns_canary_target(p_binding uuid, p_session uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  device_token text;
begin
  if caller is null or nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'nett_actor' is distinct from 'system' then
    return null;
  end if;
  perform nett.apns_lock_owner(caller);
  select t.token into device_token from nett.apns_tokens t
  where t.id = p_binding and t.owner_id = caller
    and t.environment = 'development' and t.sign_in_session_id = p_session;
  if not found then
    return null;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(device_token, 912503));
  perform nett.apns_lock_sign_in(caller, p_session);
  -- Recheck after a possible cross-owner takeover under the token lock.
  if not exists (select 1 from nett.apns_tokens t where t.id = p_binding
                 and t.owner_id = caller and t.token = device_token
                 and t.environment = 'development' and t.sign_in_session_id = p_session) then
    return null;
  end if;
  return device_token;
exception when insufficient_privilege then
  return null;
end $$;
revoke all on function nett.lock_apns_canary_target(uuid, uuid) from public, anon;
grant execute on function nett.lock_apns_canary_target(uuid, uuid) to authenticated;

create function nett.claim_apns_canary(p_binding uuid, p_session uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if nett.lock_apns_canary_target(p_binding, p_session) is null then
    return false;
  end if;
  insert into nett.audit_log (owner_id, actor_type, action, target_type, target_id, outcome)
  values (caller, 'system', 'system.apns_canary_claim', 'apns_token', p_binding::text, 'ok')
  on conflict (owner_id, target_id) where action = 'system.apns_canary_claim' do nothing;
  return found;
end $$;
revoke all on function nett.claim_apns_canary(uuid, uuid) from public, anon;
grant execute on function nett.claim_apns_canary(uuid, uuid) to authenticated;
