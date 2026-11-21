-- Server-only functions for the runtime role nett_app (D-021), which has no table privileges:
-- job enumeration for the hourly tick and the push dispatcher, and OAuth grant resolution for MCP.
-- Each returns ids and scheduling preferences only; none is callable by clients.

-- nett_app is created by 20261202400000_runtime_role.sql, which sorts after this file. Create it
-- the same idempotent way here so the grants below apply on a fresh database too.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nett_app') then
    create role nett_app nologin noinherit;
  end if;
end $$;

create or replace function nett.list_job_owners()
returns table (owner_id uuid, timezone text, digest_hour smallint, cash_check_weekday smallint, is_demo boolean)
language sql stable security definer set search_path = '' as $$
  select p.owner_id, p.timezone, p.digest_hour, p.cash_check_weekday, p.is_demo
  from nett.profiles p
  order by p.owner_id;
$$;

create or replace function nett.list_owners_with_unsent_notifications(p_limit integer)
returns table (owner_id uuid)
language sql stable security definer set search_path = '' as $$
  select n.owner_id
  from nett.notifications n
  where n.sent_at is null
  group by n.owner_id
  order by min(n.created_at)
  limit greatest(1, least(coalesce(p_limit, 200), 1000));
$$;

revoke all on function nett.list_job_owners() from public, anon, authenticated;
revoke all on function nett.list_owners_with_unsent_notifications(integer) from public, anon, authenticated;
grant execute on function nett.list_job_owners() to nett_app, service_role;
grant execute on function nett.list_owners_with_unsent_notifications(integer) to nett_app, service_role;
grant execute on function nett.resolve_oauth_grant(uuid, text) to nett_app;
