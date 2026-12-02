-- Runtime DB role for the web app and edge functions (docs/DECISIONS.md D-021).
--
-- nett_app owns nothing and has no table privileges. NOINHERIT means membership in
-- `authenticated` grants nothing until the session explicitly runs `set local role authenticated`
-- (which withUser always does, together with the verified user's claims), so RLS applies to
-- every query it can make. It may also execute the security-definer token/job functions that
-- run before the owner is known.
--
-- The role is created without LOGIN or a password here (nothing secret in git). LOGIN and the
-- password are set once per environment, out of band:
--   alter role nett_app with login password '<generated>';
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

grant authenticated to nett_app;
grant usage on schema nett to nett_app;
grant execute on function nett.resolve_device_token(text) to nett_app;
grant execute on function nett.resolve_agent_token(text) to nett_app;
