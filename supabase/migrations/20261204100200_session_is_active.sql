-- Whether a Supabase Auth session still exists (D-046, hardened). The web app's session check
-- (getClaims) verifies only the access token's signature, so a token whose session was ended (an
-- email link's session after the tap, any session after Sign out) kept working for up to an hour.
-- getSessionUser now asks this as well, once per request, and treats false, or any error, as
-- signed out.
--
-- auth.sessions is GoTrue's (hosted and local stacks create it at startup). The bare Postgres image
-- the DB tests and CI use has none, so this is plpgsql: it is created anywhere and fails, rather
-- than answering, where the table is missing. Called by the runtime role nett_app (D-021) through
-- packages/server/src/system.ts. service_role may execute it too, like every system function here:
-- local stacks connect as postgres, which inherits service_role. anon and authenticated may not.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create or replace function nett.session_is_active(p_session_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from auth.sessions s
    where s.id = p_session_id
      and (s.not_after is null or s.not_after > now())
  );
end;
$$;

revoke all on function nett.session_is_active(uuid) from public, anon, authenticated;
grant execute on function nett.session_is_active(uuid) to nett_app, service_role;
