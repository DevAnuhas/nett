-- Session checks bound to their person and their kind (D-118). nett.session_is_active(session_id)
-- answered whether a session row was live, not whose, nor whether it was a person's own sign-in or
-- an OAuth client's grant session. Each check now names all three:
--
--   nett.sign_in_session_is_active(session, user): the web and the app API (a person's sign-in:
--     the row is the user's and has no oauth_client_id, D-111's second layer).
--   nett.client_session_is_active(session, user, client): MCP, for an OAuth client's access token
--     (the row is the user's and belongs to that client), so a client's token stops working once its
--     session ends instead of when it expires.
--
-- Both also require the row to be before its not_after, as nett.session_is_active did. A null
-- argument matches nothing (`=` with null is never true), so a missing client can never pass for a
-- sign-in, nor a sign-in for a client.
--
-- auth.sessions is GoTrue's. oauth_client_id is `uuid` on GoTrue v2.199.0 (its migration
-- 20250904133000, a foreign key to auth.oauth_clients(id) on delete cascade). The functions are
-- plpgsql, as nett.session_is_active: created anywhere (the bare test image gets the table from
-- packages/server/test/db/fixtures/gotrue-sessions.sql), failing rather than answering where a
-- column is missing. A hosted Auth upgrade that renamed a column would turn every check into an
-- error (unknown: the web's error state, 503 from the app API and MCP), never into a pass;
-- scripts/auth/check-oauth-token-shape.ts asserts the columns on every Supabase CLI upgrade.
--
-- nett.session_is_active(uuid) stays in this release so a rollback of the code still works. Nothing
-- calls it once this release is deployed; a later migration drops it.
--
-- Called by the runtime role nett_app (D-021) through packages/server/src/system.ts. service_role
-- may execute them too, like every system function here. anon and authenticated may not.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create or replace function nett.sign_in_session_is_active(p_session_id uuid, p_user_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from auth.sessions s
    where s.id = p_session_id
      and s.user_id = p_user_id
      and s.oauth_client_id is null
      and (s.not_after is null or s.not_after > now())
  );
end;
$$;

create or replace function nett.client_session_is_active(p_session_id uuid, p_user_id uuid, p_client_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from auth.sessions s
    where s.id = p_session_id
      and s.user_id = p_user_id
      and s.oauth_client_id = p_client_id
      and (s.not_after is null or s.not_after > now())
  );
end;
$$;

revoke all on function nett.sign_in_session_is_active(uuid, uuid) from public, anon, authenticated;
grant execute on function nett.sign_in_session_is_active(uuid, uuid) to nett_app, service_role;

revoke all on function nett.client_session_is_active(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function nett.client_session_is_active(uuid, uuid, uuid) to nett_app, service_role;
