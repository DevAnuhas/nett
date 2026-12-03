-- Whose account an email link's token hash signs into, without using the token up (D-046 as
-- amended). /auth/confirm shows "Continue as o•••@…" on a GET and verifies the token only when
-- the person taps, so a link someone else sent cannot sign anyone in unnoticed, and a mail
-- scanner's GET spends nothing.
--
-- GoTrue keeps the hash of a user's pending one-time email token on auth.users: recovery_token
-- for a magic link, confirmation_token for a sign-up confirmation (both '' when there is none).
-- Called before anyone is signed in, by the runtime role nett_app (D-021) through
-- packages/server/src/system.ts. Only a well-formed hash is looked up: never '' or a pattern.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create or replace function nett.sign_in_link_email(p_token_hash text)
returns text
language sql stable security definer set search_path = '' as $$
  select u.email::text
  from auth.users u
  where p_token_hash ~ '^(pkce_)?[0-9a-f]{56}$'
    and (u.recovery_token = p_token_hash or u.confirmation_token = p_token_hash)
  limit 1;
$$;

revoke all on function nett.sign_in_link_email(text) from public, anon, authenticated;
grant execute on function nett.sign_in_link_email(text) to nett_app, service_role;
