-- Deleting an account (D-107), two questions only Supabase Auth's own tables can answer. Called by
-- the runtime role nett_app (D-021) through packages/server/src/system.ts; service_role may execute
-- them too, like every system function here. anon and authenticated may not.
--
-- nett.auth_user_exists: whether the auth user is still there. After the Admin API's delete, the
-- deletion confirms it this way instead of trusting Auth's answer, which can be lost on the way back
-- (a timeout after Auth committed): gone, still here, or (when this cannot answer) unknown.
--
-- nett.purge_auth_audit: GoTrue's audit log (auth.audit_log_entries) records every sign-in, sign-out
-- and Admin API call with the person's id, email address and IP address, and nothing there references
-- auth.users, so nothing cascades. This removes the entries that name a deleted user: as the actor
-- (their own events) or in the traits (Admin API events about them, `user_deleted` included, which
-- GoTrue writes in the delete's own transaction). It refuses while the user still exists, so it can
-- never erase a live account's trail, whoever calls it. It refuses the nil id too: GoTrue names it as
-- the actor of every Admin API event (the secret key's service actor), no auth user has it, so a
-- purge for it would erase the Admin API trail of every account.

create or replace function nett.auth_user_exists(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = p_user_id);
$$;

revoke all on function nett.auth_user_exists(uuid) from public, anon, authenticated;
grant execute on function nett.auth_user_exists(uuid) to nett_app, service_role;

create or replace function nett.purge_auth_audit(p_user_id uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_removed integer;
begin
  if p_user_id = '00000000-0000-0000-0000-000000000000'::uuid then
    raise exception 'the nil id is Auth''s service actor, not a user' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'the auth user still exists' using errcode = '55000';
  end if;
  delete from auth.audit_log_entries e
  where e.payload->>'actor_id' = p_user_id::text
     or e.payload->'traits'->>'user_id' = p_user_id::text;
  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

revoke all on function nett.purge_auth_audit(uuid) from public, anon, authenticated;
grant execute on function nett.purge_auth_audit(uuid) to nett_app, service_role;
